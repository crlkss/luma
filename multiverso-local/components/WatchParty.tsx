"use client";

import {useEffect,useRef,useState} from "react";

import {Check,DoorOpen,Film,LoaderCircle,Play,Plus,RefreshCw,UserRoundPlus,UsersRound} from "lucide-react";

import {familyRequest} from "@/lib/luma/family-client";
import LumaRoomChat from "./LumaRoomChat";
import {socialRequest,type SocialPerson} from "@/lib/luma/social-client";
import {chatSound} from "@/lib/luma/chat";

import {partyCorrection,type Clock,type Party} from "@/lib/luma/together";
export type {Party} from "@/lib/luma/together";

export type PartyPlayback = {
  room:Party;hosting:boolean;publish:(clock:Clock)=>Promise<void>;
};

export function usePartyPlayback(party:PartyPlayback|undefined,key:string,read:()=>Clock|undefined,apply:(clock:Clock)=>void,paused?:boolean){
  const live=useRef({party,read,apply});
  live.current={party,read,apply};
  const room=party?.room;
  const received=useRef<{room:Party;at:number}|undefined>(undefined);
  const joinedRoom=useRef<string|undefined>(undefined);
  const applyLatest=useRef<()=>void>(()=>{});
  const publishLatest=useRef<()=>void>(()=>{});
  useEffect(()=>{
    if(!room){received.current=undefined;return;}
    const previous=received.current?.room;
    if(previous?.host===room.host&&previous.playKey===room.playKey&&previous.serverTime>=room.serverTime&&previous.updatedAt>=room.updatedAt)return;
    received.current={room,at:performance.now()};
    applyLatest.current();
  },[room]);
  const hosting=party?.hosting;
  const active=party?.room.playKey===key;
  useEffect(()=>{
    if(!active||!hosting)return;
    let sending=false;
    let last:({clock:Clock;at:number})|undefined;
    const publish=async()=>{
      const {party,read}=live.current;
      const sample=read();
      if(!party||!sample)return;
      if(sending){queued=true;return;}
      const now=Date.now();
      const expected=last?last.clock.seconds+(last.clock.paused?0:(now-last.at)/1000):-100;
      if(last&&last.clock.paused===sample.paused&&Math.abs(expected-sample.seconds)<1.25&&now-last.at<6000)return;
      sending=true;
      try{await party.publish(sample);last={clock:sample,at:now};}catch{}finally{
        sending=false;
        if(activePublish&&queued){queued=false;void publish();}
      }
    };
    let queued=false,activePublish=true;
    publishLatest.current=()=>void publish();
    void publish();
    const timer=window.setInterval(publish,600);
    return()=>{activePublish=false;clearInterval(timer);publishLatest.current=()=>{};};
  },[active,hosting,key]);
  useEffect(()=>{publishLatest.current();},[paused]);

  useEffect(()=>{
    if(!active||hosting){joinedRoom.current=undefined;return;}
    const catchUp=()=>{
      const {read,apply}=live.current;
      const current=read();
      const snapshot=received.current;
      if(!snapshot||!current||snapshot.room.playKey!==key)return;
      const identity=JSON.stringify([snapshot.room.host,key]);
      const correction=partyCorrection(snapshot.room,current,performance.now()-snapshot.at,joinedRoom.current!==identity);
      if(correction)apply(correction);
      joinedRoom.current=identity;
    };
    catchUp();
    applyLatest.current=catchUp;
    const timer=window.setInterval(catchUp,850);
    return()=>{clearInterval(timer);applyLatest.current=()=>{};};
  },[active,hosting,key]);

}

function RoomCard({room,hosting,children}:{room:Party;hosting?:boolean;children:React.ReactNode}){
  const [, , season,episode]=room.playKey.split(":");
  const image=room.media.backdrop||room.media.poster;
  return <article className="party-card">
    {image&&<img className="party-art" src={image} alt="" loading="lazy" decoding="async"/>}
    <div className="party-card-content">
      <div className="party-pill">{hosting?<UsersRound size={14}/>:<DoorOpen size={14}/>}
        {hosting?"Tu sala":"Sala abierta"}</div>
      <h3>{room.media.title}</h3>
      <p>{room.media.type==="tv"&&season&&episode?`Temporada ${season} · Episodio ${episode}`:"Película"}
        {!hosting?` · Anfitrión: ${room.hostName}`:""}</p>
      {room.media.playbackEpisode?.name&&<p>{room.media.playbackEpisode.name}</p>}
      <div className="family-actions">{children}</div>
    </div>
  </article>;
}

export default function WatchPartyPanel({profile,parties,request,play,browse,sync,changeEpisode}:{
  profile:string;parties:Party[];
  request:(action:string,values?:object)=>Promise<void>;
  play:(room:Party)=>Promise<void>;
  browse:()=>void;sync:"loading"|"ready"|"error";
  changeEpisode:(room:Party)=>Promise<void>;
}){
  const [error,setError]=useState("");
  const [working,setWorking]=useState("");
  const [closing,setClosing]=useState(false);
  const [chatHost,setChatHost]=useState<string>();
  const [directory,setDirectory]=useState<SocialPerson[]>();
  const [sent,setSent]=useState<string[]>([]);
  const chatRoom=parties.find(room=>room.host===chatHost);
  const hosted=parties.find(room=>room.host===profile);
  const guests=parties.filter(room=>room.host!==profile);
  async function run(key:string,action:()=>Promise<void>){
    if(working)return;
    setError("");setWorking(key);
    try{await action();}
    catch(error){setError(error instanceof Error?error.message:"La sala no respondió.");}
    finally{setWorking("");}
  }
  return <section className="family-panel party-panel" aria-label="Salas abiertas" aria-busy={!!working}>
    <div className="party-overview">
      <div className="family-icon"><UsersRound size={23}/></div>
      <div><h3>Salas abiertas</h3><p>Disponibles para los perfiles de Luma.</p></div>
      <button type="button" aria-label="Actualizar salas" className="family-icon-action" disabled={!!working}
        onClick={()=>void run("refresh",()=>request("party-list"))}><RefreshCw size={17} className={working==="refresh"?"family-spin":""}/></button>
    </div>
    {sync==="loading"&&!parties.length&&<div className="party-empty" role="status"><LoaderCircle size={22} className="family-spin"/><h3>Buscando salas…</h3></div>}
    {sync==="error"&&<p className="family-feedback" role="status">No se pudieron actualizar las salas. Puedes reintentar.</p>}
    {!hosted&&!guests.length&&sync==="ready"&&<div className="party-empty">
      <Film size={27}/><h3>Aún no hay salas</h3><p>Abre una película o serie y selecciona «Ver juntos» para crear tu sala.</p>
      <button className="family-primary" onClick={browse}><Plus size={16}/> Elegir un título</button>
    </div>}
    {hosted&&<RoomCard room={hosted} hosting>
      <button className="family-primary" disabled={!!working} onClick={()=>void run("host-play",()=>play(hosted))}><Play size={16}/> Entrar a mi sala</button>
      {hosted.media.type==="tv"&&<button disabled={!!working} onClick={()=>void run("choose-episode",()=>changeEpisode(hosted))}>Cambiar episodio</button>}
      <button onClick={()=>setChatHost(chatHost===hosted.host?undefined:hosted.host)}>Chat de la sala</button>
      <button aria-expanded={!!directory} disabled={!!working} onClick={()=>directory?setDirectory(undefined):void run("directory",async()=>{
        const {users=[]}=await socialRequest(profile,"directory");setDirectory(users);
      })}><UserRoundPlus size={16}/> Invitar</button>
      {closing?<><button disabled={!!working} onClick={()=>void run("end",async()=>{await request("party-end");setClosing(false);})}>Confirmar cierre</button>
        <button disabled={!!working} onClick={()=>setClosing(false)}>Cancelar</button></>:
        <button disabled={!!working} onClick={()=>setClosing(true)}>Cerrar sala</button>}
    </RoomCard>}
    {hosted&&directory&&<section className="luma-room-invite" aria-label="Invitar a la sala">
      {!directory.length&&<p className="muted">Todavía no hay otros perfiles disponibles.</p>}
      {directory.map(person=><div key={person.id}><span>{person.name}</span>
        <button disabled={!!working||sent.includes(person.id)} onClick={()=>void run("invite:"+person.id,async()=>{
          await request("party-invite",{person:person.id});setSent(previous=>[...previous,person.id]);chatSound("send");
        })}>{sent.includes(person.id)?<><Check size={15}/> Enviada</>:"Invitar"}</button></div>)}
    </section>}
    {guests.map(room=><RoomCard key={room.host} room={room}>
      <button className="family-primary" disabled={!!working} onClick={()=>void run("enter:"+room.host,()=>play(room))}><Play size={16}/> Entrar a la sala</button>
      <button onClick={()=>setChatHost(chatHost===room.host?undefined:room.host)}>Chat de la sala</button>
    </RoomCard>)}
    {chatRoom&&<LumaRoomChat key={chatRoom.host+chatRoom.playKey} room={chatRoom} profile={profile} initiallyOpen/>}
    {error&&<p className="family-feedback profile-error" role="alert">{error}</p>}
  </section>;
}

export async function getParties(profileId:string,action:string,values:object={}){
  return (await familyRequest(action,{...values,profileId})).parties??[];
}
