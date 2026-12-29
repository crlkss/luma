"use client";
import {useEffect,useRef,useState} from "react";
import {ArrowLeft,Bell,Check,Plus,UserRoundPlus,UsersRound} from "lucide-react";
import {socialRequest,type SharedEpisode,type SocialGroup,type SocialMessage,type SocialPerson} from "@/lib/luma/social-client";

import LumaChat from "./LumaChat";

const READ_PREFIX="luma:group-read:";
function lastRead(profile:string,group:string){return localStorage.getItem(READ_PREFIX+profile+":"+group)??"";}
export function groupUnread(profile:string,group:SocialGroup){
  if(!group.recent?.length)return 0;
  const readThrough=lastRead(profile,group.id);
  return group.recent.filter(message=>message.at>readThrough).length;
}

export function useGroupInbox(profile:string,enabled:boolean,interval=5000){
  const [state,setState]=useState<{profile:string;groups:SocialGroup[];error:string}>();
  useEffect(()=>{
    if(!enabled)return;
    let active=true,inFlight=false,lastGroups:string|undefined;
    const refresh=async()=>{
      if(inFlight||document.hidden)return;
      inFlight=true;
      try{
        const {groups=[]}=await socialRequest(profile,"list");
        if(active){
          const fingerprint=JSON.stringify(groups);
          if(fingerprint!==lastGroups){setState({profile,groups,error:""});lastGroups=fingerprint;}
        }
      }catch(cause){
        lastGroups=undefined;
        const error=(cause as Error).message;
        if(active)setState(previous=>previous?.profile===profile&&previous.error===error?previous:
          {profile,groups:previous?.profile===profile?previous.groups:[],error});
      }finally{inFlight=false;}
    };
    void refresh();
    const timer=setInterval(refresh,interval);
    document.addEventListener("visibilitychange",refresh);
    const updateRead=()=>setState(previous=>previous?.profile===profile?{...previous}:previous);
    window.addEventListener("luma:group-read",updateRead);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("luma:group-read",updateRead);};
  },[profile,enabled,interval]);
  return enabled&&state?.profile===profile?state:undefined;
}

const EMPTY_GROUPS:SocialGroup[]=[];

export default function LumaGroups({profile,initial=EMPTY_GROUPS,inbox=false,episode,openEpisode}:{
  profile:string;initial?:SocialGroup[];inbox?:boolean;episode?:SharedEpisode;
  openEpisode:(episode:SharedEpisode)=>void;
}){
  const [groups,setGroups]=useState(initial);
  const [mode,setMode]=useState<"groups"|"inbox">(inbox?"inbox":"groups");
  const [active,setActive]=useState<string>();
  const [directory,setDirectory]=useState<SocialPerson[]>();
  const [sent,setSent]=useState<string[]>([]);
  const [messages,setMessages]=useState<SocialMessage[]>([]);
  const [share,setShare]=useState(episode);
  const [name,setName]=useState("");
  const [chatQuery,setChatQuery]=useState("");
  const [creating,setCreating]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const messageVersion=useRef(0);
  const group=groups.find(item=>item.id===active);
  const invites=groups.filter(item=>!item.accepted);

  useEffect(()=>{setGroups(initial);},[initial]);
  useEffect(()=>{
    const newest=messages.at(-1)?.at;
    if(!group||!newest||newest<=lastRead(profile,group.id))return;
    localStorage.setItem(READ_PREFIX+profile+":"+group.id,newest);
    window.dispatchEvent(new Event("luma:group-read"));
  },[profile,group,messages]);
  useEffect(()=>{
    if(!active)return;
    let live=true,inFlight=false;
    const load=async()=>{
      if(inFlight||document.hidden)return;
      inFlight=true;
      const version=messageVersion.current;
      try{const data=await socialRequest(profile,"chat",{group:active});if(live&&version===messageVersion.current)setMessages(previous=>JSON.stringify(previous)===JSON.stringify(data.messages??[])?previous:data.messages??[]);}
      catch(cause){if(live)setError((cause as Error).message);}
      finally{inFlight=false;}
    };
    void load();
    const timer=setInterval(load,2500);
    return ()=>{live=false;clearInterval(timer);};
  },[profile,active]);

  async function refresh(){
    const {groups=[]}=await socialRequest(profile,"list");
    setGroups(groups);
  }
  async function run(operation:()=>Promise<void>){
    if(busy)return;
    setError("");setBusy(true);
    try{await operation();}catch(cause){setError((cause as Error).message);}
    finally{setBusy(false);}
  }
  function open(id?:string){
    setActive(id);setMessages([]);setDirectory(undefined);setSent([]);setError("");
  }
  return <section className="family-panel luma-groups" data-conversation={Boolean(group)} aria-busy={busy}>
    {error&&<p className="family-feedback profile-error" role="alert">{error}</p>}
    {!group?<><nav className="family-actions" aria-label="Secciones de grupos">
      <button className={mode==="groups"?"family-primary":""} onClick={()=>setMode("groups")}><UsersRound size={16}/> Chats</button>
      <button className={mode==="inbox"?"family-primary":""} onClick={()=>setMode("inbox")}><Bell size={16}/> Invitaciones {invites.length||""}</button>
    </nav>
    {mode==="groups"?<>
      <input className="luma-chat-search" type="search" aria-label="Buscar chat" placeholder="Buscar conversaciones" value={chatQuery} onChange={event=>setChatQuery(event.target.value)}/>
      {share&&<p>Elige el grupo donde quieres compartir {share.name}.</p>}
      {groups.filter(item=>item.accepted&&item.name.toLocaleLowerCase().includes(chatQuery.trim().toLocaleLowerCase())).sort((a,b)=>(b.recent?.at(-1)?.at??"").localeCompare(a.recent?.at(-1)?.at??"")).map(item=><button className="group-room" key={item.id} onClick={()=>open(item.id)}>
        <span className="luma-group-avatar"><UsersRound size={21}/></span><span className="luma-group-copy"><strong>{item.name}</strong><small>{item.recent?.length?"Actividad reciente":"Conversación de grupo"}</small></span><Unread count={groupUnread(profile,item)}/>
      </button>)}
      {creating?<form className="group-composer" onSubmit={event=>{
        event.preventDefault();
        void run(async()=>{
          const result=await socialRequest(profile,"create",{name});
          await refresh();open(result.group);setCreating(false);setName("");
          const {users=[]}=await socialRequest(profile,"directory");setDirectory(users);
        });
      }}>
        <input aria-label="Nombre del grupo" placeholder="Nombre del grupo" required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/>
        <button className="family-primary" disabled={busy||!name.trim()}>Crear grupo</button>
      </form>:<button onClick={()=>setCreating(true)}><Plus size={16}/> Nuevo grupo</button>}
    </>:<>
      {!invites.length&&<p className="muted">No tienes invitaciones pendientes.</p>}
      {invites.map(item=><article className="group-room" key={item.id}>
        <div><strong>{item.name}</strong><p>Invitación de {item.ownerName}</p></div>
        <div className="family-actions">
          <button className="family-primary" disabled={busy} onClick={()=>void run(async()=>{
            await socialRequest(profile,"accept",{group:item.id});await refresh();open(item.id);
          })}>Aceptar</button>
          <button disabled={busy} onClick={()=>void run(async()=>{await socialRequest(profile,"leave",{group:item.id});await refresh();})}>Rechazar</button>
        </div>
      </article>)}
    </>}
    </>:<>
      <header className="family-actions">
        <button disabled={busy} aria-label="Volver a grupos" onClick={()=>open()}><ArrowLeft size={17}/></button>
        <strong>{group.name}</strong>
        {group.owner===profile?<button disabled={busy} onClick={()=>directory?setDirectory(undefined):void run(async()=>{
          const {users=[]}=await socialRequest(profile,"directory");setDirectory(users);
        })}><UserRoundPlus size={16}/> {directory?"Cerrar lista":"Invitar"}</button>:
          <button disabled={busy} onClick={()=>void run(async()=>{await socialRequest(profile,"leave",{group:active});await refresh();open();})}>Salir</button>}
      </header>
      {directory&&<section aria-label="Perfiles de Luma" className="group-directory">
        {!directory.length&&<p className="muted">Todavía no hay otros perfiles disponibles.</p>}
        {directory.map(user=><div className="group-room" key={user.id}>
          <strong>{user.name}</strong>
          <button disabled={busy||sent.includes(user.id)} onClick={()=>void run(async()=>{
            await socialRequest(profile,"invite",{group:active,person:user.id});setSent(old=>[...old,user.id]);
          })}>{sent.includes(user.id)?<><Check size={15}/> Enviada</>:"Invitar al grupo"}</button>
        </div>)}
      </section>}
      <LumaChat key={active} profile={profile} messages={messages} episode={share} onRemoveEpisode={()=>setShare(undefined)} onEpisode={openEpisode}
        react={async(message,emoji)=>{
          const data=await socialRequest(profile,"react",{group:active,message,emoji});
          messageVersion.current++;setMessages(data.messages??[]);
        }}
        send={async(text,reply)=>{
          const data=await socialRequest(profile,"send",{group:active,text,reply,episode:share});
          messageVersion.current++;
          setMessages(data.messages??[]);setShare(undefined);
        }}/>
    </>}
  </section>;
}

export function Unread({count}:{count:number}){
  return count>0?<i key={count} className="luma-unread" aria-label={`${count} sin leer`}>{count>99?"99+":count}</i>:null;
}
