"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {Crown,MessageCircle,UsersRound,X} from "lucide-react";
import type {Party} from "@/lib/luma/together";
import {chatSound,roomChatRequest,type RoomChat,type RoomChatRequest} from "@/lib/luma/chat";
import LumaChat from "./LumaChat";
import {Unread} from "./LumaGroups";

const activePresence=new Map<string,symbol>();

export default function LumaRoomChat({room,profile,compact=false,initiallyOpen=false,transport}:{
  room:Pick<Party,"host"|"hostName"|"playKey">;profile:string;compact?:boolean;initiallyOpen?:boolean;transport?:RoomChatRequest;
}){
  const request=useMemo(()=>transport??roomChatRequest(profile,room.host,room.playKey),[transport,profile,room.host,room.playKey]);
  const [state,setState]=useState<RoomChat>({members:[],departures:[],messages:[]});
  const [open,setOpen]=useState(initiallyOpen);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [unread,setUnread]=useState(0);
  const seen=useRef(new Set<string>());
  const lastMessage=useRef<string|undefined>(undefined);
  const first=useRef(true);
  const isOpen=useRef(open);
  isOpen.current=open;
  const revision=useRef(0);
  useEffect(()=>{
    let live=true,running=false;
    let noticeTimer:ReturnType<typeof setTimeout>;
    const identity=JSON.stringify([profile,room.host,room.playKey]);
    const lease=Symbol();
    if(!transport)activePresence.set(identity,lease);
    seen.current.clear();first.current=true;lastMessage.current=undefined;
    let inFlight:Promise<RoomChat>|undefined;
    async function update(action:"join"|"beat"){
      if(running)return;
      running=true;
      const version=revision.current;
      try{
        inFlight=request(transport?"state":action);
        const data=await inFlight;
        if(!live||version!==revision.current)return;
        const departed=data.departures.filter(item=>!seen.current.has(item.event));
        departed.forEach(item=>seen.current.add(item.event));
        if(departed.length){
          setNotice(departed.map(item=>item.name).join(", ")+(departed.length>1?" salieron de la sala.":" salió de la sala."));
          chatSound("depart");clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>setNotice(""),5000);
        }
        const index=data.messages.findIndex(message=>message.id===lastMessage.current);
        const incoming=data.messages.slice(index+1).filter(message=>message.author!==profile).length;
        if(!first.current&&incoming&&!isOpen.current){setUnread(value=>value+incoming);chatSound("message");}
        lastMessage.current=data.messages.at(-1)?.id;
        first.current=false;
        setState(data);setError("");
      }catch(cause){if(live)setError((cause as Error).message);}
      finally{running=false;inFlight=undefined;}
    }
    void update("join");
    const timer=setInterval(()=>void update("beat"),2200);
    return ()=>{
      live=false;clearInterval(timer);clearTimeout(noticeTimer);
      if(!transport)setTimeout(()=>{
        void (inFlight?.catch(()=>{})??Promise.resolve()).then(()=>{
          if(activePresence.get(identity)!==lease)return;
          activePresence.delete(identity);
          return request("leave");
        }).catch(()=>{});
      },250);
    };
  },[profile,request,room.host,room.playKey,transport]);
  return <div className={"luma-room-chat"+(compact?" luma-room-chat-overlay":"")}>
    <div className="luma-room-tools">
      <span title="Líder de la sala"><Crown size={14}/> {room.hostName}</span>
      <details><summary aria-label="Miembros de la sala"><UsersRound size={15}/> {state.members.length}</summary>
        <ul>{state.members.map(member=><li key={member.id}>{member.name}{member.id===room.host?" · Líder":""}</li>)}</ul>
      </details>
      <button className="luma-chat-toggle" aria-expanded={open} aria-label={open?"Cerrar chat":"Chat de la sala"} onClick={()=>{setOpen(value=>!value);setUnread(0);}}>
        {open?<X size={17}/>:<MessageCircle size={17}/>} Chat<Unread count={unread}/>
      </button>
    </div>
    {notice&&<p className="luma-room-notice" role="status">{notice}</p>}
    {open&&<div className="luma-room-panel">
      {error&&<p role="status">{error}</p>}
      <LumaChat profile={profile} messages={state.messages} react={async(message,emoji)=>{
        const data=await request("react",{message,emoji});
        revision.current++;setState(data);
      }} send={async(text,reply)=>{
        const data=await request("send",{text,reply});
        revision.current++;setState(data);
      }}/>
    </div>}
  </div>;
}
