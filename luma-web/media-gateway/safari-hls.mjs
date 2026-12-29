import {setTimeout as wait} from "node:timers/promises";
import {Readable} from "node:stream";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {MediaError,readBounded} from "./upstream.mjs";
import {rewritePlaylist} from "./hls.mjs";

const limit=48*1024*1024;
const attr=(line,key)=>new RegExp('(?:[:,])'+key+'=(?:"([^"]*)"|([^,]*))').exec(line)?.slice(1).find(value=>value!==undefined);
const safeCodecs=value=>{
  const codecs=(value??"").toLowerCase().split(",");
  return codecs.some(c=>/^avc[13]\./.test(c))&&codecs.every(c=>/^avc[13]\.|^mp4a\.40\.2$|^wvtt$/.test(c));
};

// Only the gateway fetches manifests and fragments. FFmpeg receives media
// bytes through pipes, never a provider playlist, network URL or credential.
export async function prepareHls(session,config,upstream,{probe,encode}){
  const signal=session.job.signal;
  const origin=new URL(session.source.url).origin;
  let nextTarget=0;
  const targets=new Map();
  const get=(resource,range)=>{
    const url=targets.get(resource)??resource;
    return upstream(url,session.policy,{signal,range,headers:new URL(url).origin===origin?session.source.headers:undefined});
  };
  async function list(url){
    const reply=await get(url);
    const text=(await readBounded(reply.stream,1024*1024)).toString("utf8");
    if(text.length<=128*1024){
      session.openingPlaylists??=new Map();
      const stable=text.includes("#EXT-X-ENDLIST")||text.includes("#EXT-X-STREAM-INF:");
      if(session.openingPlaylists.size<4)session.openingPlaylists.set(url,{text,url:reply.url,expires:Date.now()+(stable?1500:400)});
    }
    const lines=rewritePlaylist(text,reply.url,session.policy,url=>{
      const key="r"+nextTarget++;
      targets.set(key,url);
      return key;
    }).trim().split("\n");
    return lines;
  }
  let videoUrl=session.source.url;
  let lines=await list(videoUrl);
  const variants=lines.flatMap((line,i)=>line.startsWith("#EXT-X-STREAM-INF:")&&lines[i+1]&&!lines[i+1].startsWith("#")?[{
    url:lines[i+1],codecs:attr(line,"CODECS"),group:attr(line,"AUDIO"),height:Number(attr(line,"RESOLUTION")?.split("x")[1])||0,
  }]:[]);
  if(variants.length&&variants.every(v=>safeCodecs(v.codecs))){
    // The browser otherwise has to walk the same authenticated manifest tree
    // just to discover which resource can be checked with Range: bytes=0-1.
    try{
      const variantUrl=targets.get(variants[0].url);
      const variantLines=await list(variantUrl);
      session.rangeResource=parts(variantLines).entries.find(entry=>!entry.init)?.url;
    }catch(error){signal.throwIfAborted();/* Older or unusual HLS retains the browser's discovery path. */}
    session.relayHls=true;return;
  }
  let tracks=[];
  if(variants.length){
    const variant=variants.filter(v=>v.height<=1080).sort((a,b)=>Number(safeCodecs(b.codecs))-Number(safeCodecs(a.codecs))||b.height-a.height)[0]??variants[0];
    tracks=lines.filter(line=>line.startsWith("#EXT-X-MEDIA:")&&attr(line,"TYPE")==="AUDIO"&&variant.group&&attr(line,"GROUP-ID")===variant.group&&attr(line,"URI")).slice(0,8)
      .map(line=>({url:targets.get(attr(line,"URI")),language:attr(line,"LANGUAGE")}));
    videoUrl=targets.get(variant.url);
    targets.clear();
    lines=await list(videoUrl);
  }
  function parts(lines){
    let range,end=0,last="";
    const entries=[];
    let sequence=Number(lines.find(line=>line.startsWith("#EXT-X-MEDIA-SEQUENCE:"))?.split(":")[1]??0);
    if(!Number.isSafeInteger(sequence)||sequence<0)throw new MediaError("HLS_MANIFIESTO_INVALIDO");
    const entry=(url,spec)=>{
      const match=spec&&/^(\d+)(?:@(\d+))?$/.exec(spec);
      if(spec&&!match)throw new MediaError("HLS_MANIFIESTO_INVALIDO");
      url=targets.get(url)??url;
      const start=match?(match[2]===undefined?(last===url?end:0):Number(match[2])):0;
      const length=match?Number(match[1]):0;
      if(match&&(!Number.isSafeInteger(start+length)||length<=0||length>limit))throw new MediaError("RANGO_INVALIDO",416);
      end=start+length;last=url;
      return {url,start,length};
    };
    for(const line of lines){
      if(line.startsWith("#EXT-X-MAP:")){
        const url=attr(line,"URI");if(!url)throw new MediaError("HLS_MANIFIESTO_INVALIDO");
        entries.push({...entry(url,attr(line,"BYTERANGE")),init:true,sequence});
      }else if(line.startsWith("#EXT-X-BYTERANGE:"))range=line.slice("#EXT-X-BYTERANGE:".length);
      else if(!line.startsWith("#")){entries.push({...entry(line,range),sequence:sequence++});range=undefined;}
    }
    if(!entries.length)throw new MediaError("HLS_MANIFIESTO_INVALIDO");
    return {entries,firstCount:entries[0]?.init?2:1};
  }
  let total=0;
  async function bytes({url,start,length}){
    const reply=await get(url,length?'bytes='+start+'-'+(start+length-1):undefined);
    try{
      if(reply.status!==200&&reply.status!==206)throw new MediaError("RANGO_ORIGEN_INVALIDO");
      if(reply.status===206&&(!length||!String(reply.headers["content-range"]).startsWith('bytes '+start+'-'+(start+length-1)+'/')))
        throw new MediaError("RANGO_ORIGEN_INVALIDO");
      let body=await readBounded(reply.stream,limit);
      total+=body.length;if(total>config.maxFileBytes)throw new MediaError("MEDIO_SUPERA_LIMITE",413);
      if(length&&reply.status===200)body=body.subarray(start,start+length);
      if(length&&body.length!==length)throw new MediaError("RANGO_INCOMPLETO");
      return body;
    }finally{reply.stream.destroy();}
  }
  const releaseTargets=playlist=>{
    for(const line of playlist){
      const key=line.startsWith("#")?attr(line,"URI"):line;
      if(key)targets.delete(key);
    }
  };
  async function initializeTrack(track,i){
    const url=i?track.url:videoUrl;
    let playlist=i?await list(url):lines;
    const {entries,firstCount}=parts(playlist);
    if(i===0)session.rangeResource=entries.find(entry=>!entry.init)?.url;
    releaseTargets(playlist);
    const head=await Promise.all(entries.slice(0,firstCount).map(bytes));
    const file=join(session.folder,"probe-"+i);
    await writeFile(file,Buffer.concat(head),{signal,mode:0o600});
    const info=await probe(file,signal);
    for(const stream of info.streams){
      stream.input=i;
      if(track.language)stream.tags={...stream.tags,language:track.language};
    }
    return {info,stream:Readable.from((async function*(){
      yield* head;
      for(const part of entries.slice(firstCount))yield await bytes(part);
      let last=entries.at(-1).sequence;
      let activeInit=entries.filter(part=>part.init).at(-1);
      while(!playlist.includes("#EXT-X-ENDLIST")){
        const seconds=Number(playlist.find(line=>line.startsWith("#EXT-X-TARGETDURATION:"))?.split(":")[1])||4;
        await wait(Math.max(500,Math.min(5000,seconds*500)),undefined,{signal});
        playlist=await list(url);
        const update=parts(playlist);
        for(const part of update.entries){
          if(part.init){
            if(part.url!==activeInit?.url||part.start!==activeInit?.start||part.length!==activeInit?.length){
              yield await bytes(part);activeInit=part;
            }
          }else if(part.sequence>last){
            yield await bytes(part);last=part.sequence;
          }
        }
        // Each URL has already been validated and copied into this rendition.
        releaseTargets(playlist);
      }
    })())};
  }
  const inputs=[];
  const renditions=[{},...tracks];
  // Keep video and preferred audio initialization concurrent while limiting
  // simultaneous probes and downloaded fragments on low-resource gateways.
  for(let offset=0;offset<renditions.length;offset+=3){
    const batch=await Promise.allSettled(renditions.slice(offset,offset+3).map((track,index)=>initializeTrack(track,offset+index)));
    const failed=batch.find(result=>result.status==="rejected");
    if(failed)throw failed.reason;
    inputs.push(...batch.map(result=>result.value));
  }
  const streams=inputs.flatMap(x=>x.info.streams);
  const video=streams.find(s=>s.codec_type==="video");
  if(!variants.length&&video?.codec_name==="h264"&&video.pix_fmt==="yuv420p"&&streams.filter(s=>s.codec_type==="audio").every(s=>s.codec_name==="aac"&&s.profile==="LC")){
    session.relayHls=true;return;
  }
  await encode("pipe:0",session.output,signal,{info:{...inputs[0].info,streams},stream:inputs[0].stream,
    extraInputs:inputs.slice(1).map(x=>x.stream),limit:config.maxFileBytes,preferred:session.preferred,threads:config.threads});
}
