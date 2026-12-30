import type {Media,Progress} from "@/lib/types";
import type {ExternalPlayer} from "./external-player";

const prefix="luma:external-session:";
const maxAge=24*60*60*1000;
export type ExternalSession={id:string;profile:string;key:string;media:Media;player:ExternalPlayer;duration?:number;created:number};
export type ExternalReturn={session:ExternalSession;status:"success"|"cancel"|"error";record?:Progress};

export function createExternalSession(profile:string,key:string,media:Media,player:ExternalPlayer,duration?:number):ExternalSession{
  // Store minimal metadata locally so a callback can recover even after iOS reloads the web app.
  const {episodes,seasons,cast,directors,keywords,synopsisTerms,alternateTitles,...compact}=media;
  const session={id:crypto.randomUUID(),profile,key,media:compact,player,duration,created:Date.now()};
  try{
    for(let index=localStorage.length-1;index>=0;index--){
      const item=localStorage.key(index);
      if(!item?.startsWith(prefix))continue;
      try{if(Date.now()-JSON.parse(localStorage.getItem(item)||"{}").created>maxAge)localStorage.removeItem(item);}catch{localStorage.removeItem(item);}
    }
    localStorage.setItem(prefix+session.id,JSON.stringify(session));
  }catch{}
  return session;
}

export function externalCallbackUrl(session:ExternalSession,status:ExternalReturn["status"],base=window.location.href,standalone=false){
  const address=new URL(base);address.search="";
  address.hash=new URLSearchParams({lumaExternal:session.id,result:status}).toString();
  // iOS can route webapp:// to an installed home-screen app. Using the
  // HTTPS address here would move the user to Safari's separate storage.
  return standalone?`webapp://${address.host}${address.pathname}${address.hash}`:address.href;
}

export function parseExternalReturn(address:string,lookup:(id:string)=>ExternalSession|undefined):ExternalReturn|undefined{
  const url=new URL(address);
  const params=new URLSearchParams(url.hash.slice(1).replace("?","&"));
  for(const [key,value] of url.searchParams)if(!params.has(key))params.set(key,value);
  const id=params.get("lumaExternal"),status=params.get("result");
  if(!id||!(/^[a-f0-9-]{36}$/i.test(id))||(status!=="success"&&status!=="cancel"&&status!=="error"))return;
  const session=lookup(id);
  if(!session||session.id!==id||Date.now()-session.created>maxAge)return;
  let record:Progress|undefined;
  const position=params.get("position")??params.get("currentTime");
  const seconds=position!==null&&position.trim()!==""?Number(position):NaN;
  const reported=Number(params.get("duration"));
  const duration=reported>0&&reported<=86400?reported:session.duration;
  if(status!=="error"&&!session.media.live&&Number.isFinite(seconds)&&seconds>=0&&duration&&duration>0&&seconds<=duration+2){
    const [,,season,episode]=session.key.split(":");
    record={key:session.key,media:session.media,platform:session.media.platform,season:season===undefined?undefined:Number(season),episode:episode===undefined?undefined:Number(episode),duration,seconds:Math.min(seconds,duration),updatedAt:new Date().toISOString()};
  }
  return {session,status,record};
}

const pendingKey=(profile:string)=>"luma:external-progress:"+profile;
export function pendingExternalProgress(profile:string):Progress|undefined{
  try{return JSON.parse(localStorage.getItem(pendingKey(profile))||"null")??undefined;}catch{return undefined;}
}
export function acknowledgeExternalProgress(profile:string,record:Progress){
  try{if(pendingExternalProgress(profile)?.updatedAt===record.updatedAt)localStorage.removeItem(pendingKey(profile));}catch{}
}

export async function receiveExternalReturn():Promise<ExternalReturn|undefined>{
  let result:ExternalReturn|undefined;
  try{result=parseExternalReturn(window.location.href,id=>JSON.parse(localStorage.getItem(prefix+id)||"null"));}catch{return;}
  if(!result)return;
  // Remove callback parameters before further navigation; never persist returned stream URLs.
  const clean=new URL(window.location.href);clean.search="";clean.hash="";history.replaceState(history.state,"",clean.href);
  try{localStorage.removeItem(prefix+result.session.id);}catch{}
  if(result.record){
    try{localStorage.setItem(pendingKey(result.session.profile),JSON.stringify(result.record));}catch{}
    const reply=await fetch("/api/progress",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...result.record,profile:result.session.profile}),keepalive:true}).catch(()=>undefined);
    if(reply?.ok)acknowledgeExternalProgress(result.session.profile,result.record);
    else result={...result,record:undefined};
  }
  window.dispatchEvent(new CustomEvent("luma:external-return",{detail:result}));
  return result;
}
