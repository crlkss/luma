import {execFile,spawn} from "node:child_process";
import {createWriteStream} from "node:fs";
import {mkdir,mkdtemp,readdir,stat} from "node:fs/promises";
import {join} from "node:path";
import {Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import {promisify} from "node:util";
import {MediaError,openUpstream} from "./upstream.mjs";

const exec=promisify(execFile);
const inputFormats="mov,matroska,webm,avi,mpegts";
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

export async function encode(input,output,signal,{preferred="",threads=2}={}){
  const info=await probe(input,signal);
  const video=info.streams.find(stream=>stream.codec_type==="video"&&!stream.disposition?.attached_pic);
  if(!video||video.width<1||video.height<1||video.width*video.height>3840*2160||Number(info.format?.duration)>21600)
    throw new MediaError("ARCHIVO_FUERA_DE_PERFIL",415);
  const audio=info.streams.filter(stream=>stream.codec_type==="audio").slice(0,8);
  const choose=audio.findIndex(stream=>shortLanguage(stream.tags?.language)===preferred);
  const defaultAudio=choose>=0?choose:Math.max(0,audio.findIndex(stream=>stream.disposition?.default));
  const copyVideo=video.codec_name==="h264"&&video.pix_fmt==="yuv420p"&&video.level<=51&&
    ["Constrained Baseline","Baseline","Main","High"].includes(video.profile);
  const options=["-map",`0:${video.index}`,"-c:v",copyVideo?"copy":"libx264"];
  if(!copyVideo)options.push("-preset","veryfast","-crf","21","-vf","pad=ceil(iw/2)*2:ceil(ih/2)*2","-pix_fmt","yuv420p",
    "-threads",String(threads),"-force_key_frames","expr:gte(t,n_forced*4)");
  for(const [i,stream] of audio.entries()){
    const copy=stream.codec_name==="aac"&&stream.profile==="LC"&&stream.channels<=2;
    options.push("-map",`0:${stream.index}`,`-c:a:${i}`,copy?"copy":"aac");
    if(!copy)options.push(`-ac:a:${i}`,"2",`-b:a:${i}`,"160k");
  }
  const variants=audio.length?["v:0,agroup:audio,name:video",...audio.map((stream,i)=>
    `a:${i},agroup:audio,language:${shortLanguage(stream.tags?.language)},default:${i===defaultAudio?"yes":"no"},name:audio${i}`)].join(" "):"v:0,name:video";
  const inputOptions=String(info.format?.format_name).split(",").includes("mov")?
    ["-enable_drefs","0","-use_absolute_path","0"]:[];
  await mkdir(output,{recursive:true});
  await new Promise((resolve,reject)=>{
    const process=spawn("ffmpeg",[
      "-nostdin","-v","error","-protocol_whitelist","file","-format_whitelist",inputFormats,...inputOptions,
      "-threads",String(threads),"-i",input,"-sn","-dn","-map_metadata","-1",...options,
      "-f","hls","-hls_time","4","-hls_playlist_type","event","-hls_segment_type","fmp4",
      "-hls_flags","independent_segments+temp_file","-master_pl_name","index.m3u8",
      "-var_stream_map",variants,"-hls_fmp4_init_filename","init-%v.mp4","-hls_segment_filename","segment-%v-%06d.m4s","track-%v.m3u8",
    ],{cwd:output,stdio:"ignore",signal,windowsHide:true});
    process.once("error",reject);
    process.once("close",code=>code===0?resolve():reject(new MediaError("CONVERSION_FALLIDA",415)));
  });
}

export async function prepareFile(session,config,upstream=openUpstream){
  session.folder=await mkdtemp(join(config.workspace,"luma-media-"));
  const input=join(session.folder,"input");
  session.output=join(session.folder,"hls");
  const signal=session.job.signal;
  const {stream,headers,status}=await upstream(session.source.url,session.policy,{headers:session.source.headers,signal});
  if(status!==200||Number(headers["content-length"])>config.maxFileBytes){
    stream.destroy();
    throw new MediaError("TAMANO_O_RESPUESTA_NO_ADMITIDOS",413);
  }
  await pipeline(stream,sizeLimit(config.maxFileBytes),createWriteStream(input,{flags:"wx",mode:0o600}),{signal});
  await encode(input,session.output,signal,{preferred:session.preferred,threads:config.threads});
}

export async function generatedBytes(folder) {
  const entries=await readdir(folder).catch(()=>[]);
  const sizes=await Promise.all(entries.map(name=>stat(join(folder,name)).then(file=>file.size,()=>0)));
  return sizes.reduce((sum,bytes)=>sum+bytes,0);
}
