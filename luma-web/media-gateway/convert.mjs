import {execFile,spawn} from "node:child_process";
import {createWriteStream} from "node:fs";
import {mkdir,mkdtemp,readdir,rm,stat,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {Readable,Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import {promisify} from "node:util";
import {MediaError,openUpstream} from "./upstream.mjs";

import {prepareHls} from "./safari-hls.mjs";

const exec=promisify(execFile);
const inputFormats="mov,matroska,webm,avi,mpegts,mpeg,mxf,flv,ogg,asf,aac,ac3,eac3,mp3";
const probeBytes=2*1024*1024;
const earlyProbeBytes=512*1024;
const shortLanguage=value=>typeof value==="string"&&/^[a-zA-Z0-9-]{2,12}$/.test(value)?value.toLowerCase():"und";

export function sizeLimit(limit) {
  let bytes=0;
  return new Transform({transform(chunk,_encoding,done){
    bytes+=chunk.length;
    if(bytes>limit)done(new MediaError("MEDIO_SUPERA_LIMITE",413));
    else done(null,chunk);
  }});
}

async function probe(input,signal){
  const {stdout}=await exec("ffprobe",["-v","error","-protocol_whitelist","file",
    "-format_whitelist",inputFormats,"-enable_drefs","0","-use_absolute_path","0",
    "-show_streams","-show_format","-of","json",input],{signal,timeout:20000,maxBuffer:512*1024,windowsHide:true});
  return JSON.parse(stdout);
}

const primaryVideo=info=>info?.streams?.find(stream=>stream.codec_type==="video"&&!stream.disposition?.attached_pic);

async function encode(input,output,signal,{preferred="",threads=2,info,stream,extraInputs=[],limit,provider}={}){
  info??=await probe(input,signal);
  const video=primaryVideo(info);
  if(!video||video.width<1||video.height<1||video.width*video.height>3840*2160||Number(info.format?.duration)>21600)
    throw new MediaError("ARCHIVO_FUERA_DE_PERFIL",415);
  const audio=info.streams.filter(stream=>stream.codec_type==="audio").slice(0,8);
  const duration=Number(info.format?.duration);
  if(/^nuve(?:\+| debrid)/i.test(provider??"")&&duration>0&&duration<=25&&
    (!audio.length||String(info.format?.format_name).split(",").includes("mov")))
    throw new MediaError("FUENTE_AVISO",415);
  const choose=audio.findIndex(stream=>shortLanguage(stream.tags?.language)===preferred);
  const defaultAudio=choose>=0?choose:Math.max(0,audio.findIndex(stream=>stream.disposition?.default));
  const copyVideo=video.codec_name==="h264"&&video.pix_fmt==="yuv420p"&&video.level>0&&video.level<=42&&
    video.width<=1920&&video.height<=1080&&
    ["Constrained Baseline","Baseline","Main","High"].includes(video.profile);
  const options=["-map",`${video.input??0}:${video.index}`,"-c:v",copyVideo?"copy":"libx264"];
  if(!copyVideo)options.push("-preset","veryfast","-crf","21","-maxrate","6500k","-bufsize","13000k",
    "-vf","scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-pix_fmt","yuv420p","-profile:v","high","-level:v","4.2","-fpsmax","60",
    "-threads",String(threads),"-force_key_frames","expr:gte(t,n_forced*2)");
  for(const [i,stream] of audio.entries()){
    const copy=stream.codec_name==="aac"&&stream.profile==="LC"&&stream.channels<=2;
    options.push("-map",`${stream.input??0}:${stream.index}`,`-c:a:${i}`,copy?"copy":"aac");
    if(!copy)options.push(`-ac:a:${i}`,"2",`-b:a:${i}`,"160k");
  }
  const variants=audio.length?["v:0,agroup:audio,name:video",...audio.map((stream,i)=>
    `a:${i},agroup:audio,language:${shortLanguage(stream.tags?.language)},default:${i===defaultAudio?"yes":"no"},name:audio${i}`)].join(" "):"v:0,name:video";
  const inputOptions=String(info.format?.format_name).split(",").includes("mov")?
    ["-enable_drefs","0","-use_absolute_path","0"]:[];
  await mkdir(output,{recursive:true});
  const process=spawn("ffmpeg",[
      "-nostdin","-v","error","-protocol_whitelist",stream?"pipe,file":"file","-format_whitelist",inputFormats,...inputOptions,
      "-threads",String(threads),"-i",input,...extraInputs.flatMap((_,i)=>["-protocol_whitelist","pipe","-format_whitelist",inputFormats,"-i",`pipe:${i+3}`]),"-sn","-dn","-map_metadata","-1",...options,
      "-f","hls","-hls_time","2","-hls_playlist_type","event","-hls_segment_type","fmp4",
      "-hls_flags","independent_segments+temp_file","-master_pl_name","index.m3u8",
      "-var_stream_map",variants,"-hls_fmp4_init_filename","init-%v.mp4","-hls_segment_filename","segment-%v-%06d.m4s","track-%v.m3u8",
    ],{cwd:output,stdio:[stream?"pipe":"ignore","ignore","ignore",...extraInputs.map(()=>"pipe")],signal,windowsHide:true});
  const encoding=new Promise((resolve,reject)=>{
    let failure;
    process.once("error",error=>{failure=error;});
    process.once("close",code=>code===0&&!failure?resolve():reject(failure??new MediaError("CONVERSION_FALLIDA",415)));
  });
  if(!stream){await encoding;return;}
  const pipes=[stream,...extraInputs].map((source,i)=>pipeline(source,sizeLimit(limit),i?process.stdio[i+2]:process.stdin,{signal}).catch(error=>{
    if(error.code!=="EPIPE"&&error.code!=="ERR_STREAM_PREMATURE_CLOSE")throw error;
  }));
  try{await Promise.all([encoding,...pipes]);}
  catch(error){
    process.kill();
    await Promise.allSettled([...pipes,encoding]);
    throw error;
  }
}

export async function prepareFile(session,config,upstream=openUpstream){
  session.folder=await mkdtemp(join(config.workspace,"luma-media-"));
  const input=join(session.folder,"input");
  session.output=join(session.folder,"hls");
  const signal=session.job.signal;
  const hls=()=>prepareHls(session,config,upstream,{probe,encode});
  if(session.source.mode==="hls")return hls();
  const {stream,headers,status}=await upstream(session.source.url,session.policy,{headers:session.source.headers,signal});
  if(status===200&&String(headers["content-type"]).toLowerCase().includes("mpegurl")){
    session.source.mode="hls";
    stream.destroy();
    return hls();
  }
  if(status!==200||Number(headers["content-length"])>config.maxFileBytes){
    stream.destroy();
    throw new MediaError("TAMANO_O_RESPUESTA_NO_ADMITIDOS",413);
  }
  const iterator=stream[Symbol.asyncIterator]();
  const prefix=[];
  let buffered=0;
  let ended=false;
  try{
    async function collect(limit){
      while(buffered<limit&&!ended){
        const next=await iterator.next();
        if(next.done){ended=true;break;}
        prefix.push(next.value);
        buffered+=next.value.length;
        if(buffered>config.maxFileBytes)throw new MediaError("TAMANO_O_RESPUESTA_NO_ADMITIDOS",413);
        if(buffered>=12&&buffered-next.value.length<12){
          // Keep the same upstream response for probing and FFmpeg.
          const header=Buffer.concat(prefix,Math.min(buffered,32)).toString("utf8").trimStart();
          session.source.mode=header.startsWith("#EXTM3U")?"hls":"file";
          if(session.source.mode==="hls")return;
        }
      }
    }
    await collect(earlyProbeBytes);
    if(session.source.mode==="hls"){stream.destroy();return hls();}
    if(!buffered||buffered>config.maxFileBytes)throw new MediaError("TAMANO_O_RESPUESTA_NO_ADMITIDOS",413);
    const options={preferred:session.preferred,threads:config.threads,provider:session.source.provider};
    const magic=Buffer.concat(prefix,Math.min(buffered,12));
    const earlyContainer=magic.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))||magic.subarray(4,8).toString()==="ftyp";
    let info;
    if(!ended&&earlyContainer&&buffered<probeBytes){
      await writeFile(input,Buffer.concat(prefix,buffered),{mode:0o600,signal});
      info=await probe(input,signal).catch(()=>undefined);
      signal.throwIfAborted();
      // Container headers must identify all reported streams and the video dimensions.
      // Otherwise keep reading the original response to the established probe threshold.
      if(!(primaryVideo(info)?.width>0&&primaryVideo(info)?.height>0&&Number(info.format?.duration)>0&&
          info.streams.every(track=>track.codec_type!=="audio"||track.codec_name))){
        info=undefined;await collect(probeBytes);
      }
    }else if(!ended)await collect(probeBytes);
    if(!info)await writeFile(input,Buffer.concat(prefix,buffered),{mode:0o600,signal});
    if(ended){
      await encode(input,session.output,signal,options);
      return;
    }
    info??=await probe(input,signal).catch(()=>undefined);
    signal.throwIfAborted();
    async function* replay(includePrefix){
      if(includePrefix)yield* prefix;
      for(let next=await iterator.next();!next.done;next=await iterator.next())yield next.value;
    }
    if(primaryVideo(info)?.width>0){
      // FFmpeg reads the header and the remaining bytes from the same authorized
      // response. Backpressure keeps the media bounded in memory.
      await rm(input);
      await encode("pipe:0",session.output,signal,{...options,info,limit:config.maxFileBytes,
        stream:Readable.from(replay(true))});
    }else{
      // For example, MP4 files whose index sits at the end must stay seekable.
      await pipeline(Readable.from(replay(false)),sizeLimit(Math.min(config.maxFileBytes,config.maxSpoolBytes)-buffered),
        createWriteStream(input,{flags:"a",mode:0o600}),{signal});
      await encode(input,session.output,signal,options);
    }
  }finally{
    stream.destroy();
    await rm(input,{force:true}).catch(()=>{});
  }
}

export async function generatedBytes(folder) {
  const entries=await readdir(folder).catch(()=>[]);
  const sizes=await Promise.all(entries.map(name=>stat(join(folder,name)).then(file=>file.size,()=>0)));
  return sizes.reduce((sum,bytes)=>sum+bytes,0);
}
