import {createReadStream} from "node:fs";
import {stat} from "node:fs/promises";
import {basename,extname} from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {S3Client,PutObjectCommand,GetObjectCommand,HeadObjectCommand} from "@aws-sdk/client-s3";
import {Upload} from "@aws-sdk/lib-storage";

const [file,tmdb,...args]=process.argv.slice(2);
if(!file||!/^[1-9]\d{0,11}$/.test(tmdb??"")||!args.includes("--authorized"))throw Error("Uso: npm run upload -- <archivo> <id tmdb> --authorized [--imdb tt1234567] [--episode 1:2]");
const option=name=>{const index=args.indexOf(name);return index>=0?args[index+1]:undefined;};
const imdb=option("--imdb"),episode=option("--episode");
if(imdb&&!/^tt\d{7,12}$/.test(imdb))throw Error("IMDb inválido");
if(episode&&!/^\d{1,4}:[1-9]\d{0,5}$/.test(episode))throw Error("Episodio inválido");
const account=process.env.CLOUDFLARE_ACCOUNT_ID,accessKeyId=process.env.R2_ACCESS_KEY_ID,secretAccessKey=process.env.R2_SECRET_ACCESS_KEY;
if(!account||!accessKeyId||!secretAccessKey)throw Error("Configura las credenciales R2 en el entorno local.");
const Bucket=process.env.R2_BUCKET||"luma-originals-private";
const client=new S3Client({region:"auto",endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey}});
const extension=extname(file).toLowerCase();
const mime={".mp4":"video/mp4",".m4v":"video/mp4",".mkv":"video/x-matroska",".webm":"video/webm",".mov":"video/quicktime"}[extension];
if(!mime)throw Error("Formato de video inválido.");
const info=await stat(file);if(!info.isFile()||info.size<=0)throw Error("Archivo inválido.");
const probe=JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-show_format","-of","json",file],{encoding:"utf8",maxBuffer:4*1024*1024}));
const video=probe.streams.find(s=>s.codec_type==="video"&&s.disposition?.attached_pic!==1);
if(!video||!Number.isFinite(video.height))throw Error("No se encontró una pista de video válida.");
const digest=createHash("sha256");for await(const chunk of createReadStream(file))digest.update(chunk);
const hash=digest.digest("hex"),Key=`media/${hash}${extension}`;
const langs=[...new Set(probe.streams.filter(s=>s.codec_type==="audio").map(s=>s.tags?.language).filter(Boolean))];
const edition={key:Key,filename:basename(file),quality:`${video.height}p`,languages:langs,size:info.size,videoCodec:video.codec_name,audio:probe.streams.filter(s=>s.codec_type==="audio").map(s=>({language:s.tags?.language??"und",codec:s.codec_name})),embeddedSubtitles:probe.streams.filter(s=>s.codec_type==="subtitle").map(s=>({language:s.tags?.language??"und",codec:s.codec_name}))};
let exists=false;try{const current=await client.send(new HeadObjectCommand({Bucket,Key}));exists=current.ContentLength===info.size;}catch(error){if(error.$metadata?.httpStatusCode!==404)throw error;}
if(!exists){
 const upload=new Upload({client,params:{Bucket,Key,Body:createReadStream(file),ContentType:mime,ContentLength:info.size,CacheControl:"private, no-store",Metadata:{sha256:hash}},queueSize:3,partSize:16*1024*1024,leavePartsOnError:false});
 upload.on("httpUploadProgress",p=>{if(p.loaded)process.stdout.write(`\rSubiendo ${Math.floor(p.loaded/info.size*100)}%`);});
 await upload.done();console.log("\nArchivo subido.");
}
const checked=await client.send(new HeadObjectCommand({Bucket,Key}));if(checked.ContentLength!==info.size||checked.Metadata?.sha256!==hash)throw Error("El objeto no coincide con el archivo local.");
const type=episode?"series":"movie",suffix=episode?`:${episode}`:"";
const canonical=`catalog/${type}/tmdb:${tmdb}${suffix}.json`;
let index={authorized:true,editions:[]};
try{const previous=await client.send(new GetObjectCommand({Bucket,Key:canonical}));index=JSON.parse(await previous.Body.transformToString());}catch(error){if(error.$metadata?.httpStatusCode!==404)throw error;}
if(!index.authorized||!Array.isArray(index.editions))throw Error("Catálogo previo inválido.");
index.editions=[...index.editions.filter(item=>item.key!==Key),edition].slice(-12);
for(const target of [canonical,...(imdb?[`catalog/${type}/${imdb}${suffix}.json`]:[])])await client.send(new PutObjectCommand({Bucket,Key:target,Body:JSON.stringify(index),ContentType:"application/json",CacheControl:"private, no-store"}));
console.log(`Publicado en índice privado: ${type} TMDB ${tmdb}${suffix}; ${edition.quality}; ${langs.join(", ")||"idioma sin etiqueta"}`);
