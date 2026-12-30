export type ExternalPlayer="outplayer"|"infuse"|"vlc";

export const externalPlayerStores={
  outplayer:"https://apps.apple.com/mx/app/outplayer/id1449923287",
  infuse:"https://apps.apple.com/mx/app/infuse/id1136220934",
  vlc:"https://apps.apple.com/mx/app/vlc-media-player/id650377962",
};
export const externalPlayerNames={outplayer:"Outplayer",infuse:"Infuse",vlc:"VLC"};
export const externalPlayerOptions=["outplayer","vlc","infuse"] as const;

export function isAppleMobile(userAgent:string,platform:string,touchPoints:number){
  return /iPhone|iPad|iPod/.test(userAgent)||(platform==="MacIntel"&&touchPoints>1);
}

function mediaAddress(value:string){
  const url=new URL(value);
  if(!["https:","http:"].includes(url.protocol)||url.username||url.password)throw Error("Invalid media URL");
  return url;
}

export type ExternalLinkOptions={filename?:string;subtitle?:string;returnUrl?:string;cancelUrl?:string;errorUrl?:string};
export function externalPlayerLink(player:ExternalPlayer,mediaUrl:string,title:string,resume:number,options:ExternalLinkOptions={}){
  const url=mediaAddress(mediaUrl);
  const address=encodeURIComponent(url.href);
  const append=(key:string,value:string|undefined)=>value?`&${key}=${encodeURIComponent(value)}`:"";
  const subtitle=options.subtitle?mediaAddress(options.subtitle).href:undefined;
  const callbacks=append("x-success",options.returnUrl)+append("x-error",options.errorUrl)+append("x-cancel",options.cancelUrl);
  if(player==="vlc")return `vlc-x-callback://x-callback-url/stream?url=${address}`+append("sub",subtitle)+append("x-success",options.returnUrl);
  const filename=(options.filename||title).slice(0,180);
  const extension=url.pathname.match(/\.(mkv|mp4|m4v|mov|webm|m3u8|ts|avi|mpd)$/i)?.[0]??"";
  const name=filename.match(/\.(mkv|mp4|m4v|mov|webm|m3u8|ts|avi|mpd)$/i)?filename:filename+extension;
  const base=`${player}://x-callback-url/play?url=${address}&position=${Math.max(0,Math.floor(Number.isFinite(resume)?resume:0))}&filename=${encodeURIComponent(name)}`;
  return base+append(player==="outplayer"?"subtitle":"sub",subtitle)+callbacks;
}
