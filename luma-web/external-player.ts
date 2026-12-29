export type ExternalPlayer="infuse"|"vlc";

export const externalPlayerStores={
  infuse:"https://apps.apple.com/mx/app/infuse/id1136220934",
  vlc:"https://apps.apple.com/mx/app/vlc-media-player/id650377962",
};

export function isAppleMobile(userAgent:string,platform:string,touchPoints:number){
  return /iPhone|iPad|iPod/.test(userAgent)||(platform==="MacIntel"&&touchPoints>1);
}

export function externalPlayerLink(player:ExternalPlayer,mediaUrl:string,title:string,resume:number){
  const url=new URL(mediaUrl);
  if(!["https:","http:"].includes(url.protocol)||url.username||url.password)
    throw Error("El enlace multimedia no es válido.");
  const address=encodeURIComponent(url.href);
  if(player==="vlc")return `vlc-x-callback://x-callback-url/stream?url=${address}`;
  return `infuse://x-callback-url/play?url=${address}&position=${Math.max(0,Math.floor(Number.isFinite(resume)?resume:0))}&filename=${encodeURIComponent(title.slice(0,180)+(url.pathname.match(/\.[a-z0-9]{2,5}$/i)?.[0]??""))}`;
}
