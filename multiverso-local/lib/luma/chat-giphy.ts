const apiKey=process.env.NEXT_PUBLIC_LUMA_GIPHY_KEY;
export type GiphyGif={id:string;title:string;src:string;still:string};

const validId=(value:unknown):value is string=>typeof value==="string"&&/^[a-z0-9]{5,40}$/i.test(value);

function giphyUrl(value:unknown){
  if(typeof value!=="string")return "";
  try{
    const url=new URL(value);
    return url.protocol==="https:"&&/^media\d*\.giphy\.com$/.test(url.hostname)&&!url.username&&!url.password?value:"";
  }catch{return "";}
}

type Entry={id?:unknown;rating?:string;alt_text?:string;title?:string;
  images?:{fixed_height?:{url?:string};fixed_height_still?:{url?:string}}};
function model(entry:Entry):GiphyGif|undefined{
  const src=giphyUrl(entry.images?.fixed_height?.url);
  const still=giphyUrl(entry.images?.fixed_height_still?.url);
  if(!validId(entry.id)||entry.rating!=="g"||!src||!still)return;
  return {id:entry.id,title:entry.alt_text||entry.title||"GIF de GIPHY",src,still};
}

async function query(endpoint:string,parameters:Record<string,string>,signal?:AbortSignal){
  if(!apiKey)throw new Error("GIPHY no está configurado.");
  const url=new URL("https://api.giphy.com/v1/gifs/"+endpoint);
  url.search=new URLSearchParams({...parameters,api_key:apiKey,rating:"g"}).toString();
  const response=await fetch(url,{signal,referrerPolicy:"no-referrer"});
  if(!response.ok)throw new Error("No se pudo conectar con GIPHY.");
  return (await response.json()).data as Entry|Entry[];
}

export async function searchGifs(text:string,signal?:AbortSignal){
  const data=await query(text?"search":"trending",{...(text?{q:text,lang:"es"}:{}),limit:"12"},signal);
  return Array.isArray(data)?data.map(model).filter((item):item is GiphyGif=>!!item):[];
}

const previews=new Map<string,GiphyGif>();
export function rememberGif(gif:GiphyGif){
  if(previews.size>=120)previews.delete(previews.keys().next().value!);
  previews.set(gif.id,gif);
}
export async function resolveGif(id:string,signal?:AbortSignal){
  if(!validId(id))return;
  if(previews.has(id))return previews.get(id);
  const data=await query(id,{},signal);
  const gif=data&&!Array.isArray(data)?model(data):undefined;
  if(gif)rememberGif(gif);
  return gif;
}
