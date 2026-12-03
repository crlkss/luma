import {familyRequest} from "./family-client";
import type {SocialMessage} from "./social-client";

const GIF_ID=/^[a-z0-9]{5,40}$/i;
const GIF_MARKER="[giphy:";
export const reactions=["❤️","😂","👍","😮","😢","🔥"] as const;

export type ChatSound="message"|"invite"|"send"|"reaction"|"depart"|"join";
export function chatSound(sound:ChatSound){
  window.dispatchEvent(new CustomEvent("luma:chat-sound",{detail:sound}));
}

export function chatBody(text:string,gif?:string){
  const body=text.trim();
  if(!gif||!GIF_ID.test(gif))return body;
  return GIF_MARKER+gif+"]"+(body?"\n"+body:"");
}

export function readChatBody(body:string){
  const match=body.match(/^\[giphy:([a-z0-9]{5,40})\](?:\n|$)/i);
  return match?{gif:match[1],text:body.slice(match[0].length)}:{text:body};
}

export type RoomMember={id:string;name:string};
export type Departure=RoomMember&{event:string};
export type RoomChat={members:RoomMember[];departures:Departure[];messages:SocialMessage[]};
export type RoomChatAction="join"|"beat"|"state"|"send"|"leave"|"react";
export type RoomChatRequest=(action:RoomChatAction,values?:{text?:string;reply?:string;message?:string;emoji?:string})=>Promise<RoomChat>;

export function roomChatRequest(profileId:string,host:string,playKey:string):RoomChatRequest{
  return (action,values)=>familyRequest("party-room-"+action,{profileId,host,playKey,...values}) as unknown as Promise<RoomChat>;
}
