"use client";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,Bell,Check,ChevronRight,Plus,Search,UserRoundPlus,UsersRound} from "lucide-react";
import {socialRequest,type SharedEpisode,type SocialGroup,type SocialMessage,type SocialPerson} from "@/lib/luma/social-client";

import LumaChat from "./LumaChat";
import {ProfileAvatar} from "./ProfileAvatar";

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
const newest=(conversation?:SocialGroup)=>conversation?.recent?.reduce((latest,message)=>message.at>latest?message.at:latest,"")??"";
const normalize=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase().replace(/^@/,"").trim();
const matchesContact=(person:SocialPerson,query:string)=>!query||normalize(person.name).includes(query)||normalize(person.loginName||"").includes(query);

function ContactAvatar({person}:{person:SocialPerson}){
  return <ProfileAvatar className="luma-contact-avatar" profile={{...person,color:person.color??"#29292c"}}/>;
}

export default function LumaGroups({profile,initial=EMPTY_GROUPS,inbox=false,episode,openEpisode,fullPage=false,onClose,onOpenProfile}:{
  profile:string;initial?:SocialGroup[];inbox?:boolean;episode?:SharedEpisode;fullPage?:boolean;onClose?:()=>void;onOpenProfile?:(id:string)=>void;
  openEpisode:(episode:SharedEpisode)=>void;
}){
  const [groups,setGroups]=useState(initial);
  const [mode,setMode]=useState<"contacts"|"groups"|"inbox">(inbox?"inbox":"contacts");
  const [active,setActive]=useState<string>();
  const activeRef=useRef(active);activeRef.current=active;
  const [contacts,setContacts]=useState<SocialPerson[]>();
  const [inviting,setInviting]=useState(false);
  const [sent,setSent]=useState<string[]>([]);
  const [messages,setMessages]=useState<SocialMessage[]>([]);
  const [share,setShare]=useState(episode);
  const [name,setName]=useState("");
  const [chatQuery,setChatQuery]=useState("");
  const [creating,setCreating]=useState(false);
  const [selectedPeople,setSelectedPeople]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const busyRef=useRef(false);
  const messageVersion=useRef(0);
  const root=useRef<HTMLElement>(null);
  const group=groups.find(item=>item.id===active);
  const invites=groups.filter(item=>!item.accepted);
  const contactMap=useMemo(()=>new Map(contacts?.map(person=>[person.id,person])),[contacts]);
  const directByPerson=useMemo(()=>new Map(groups.filter(item=>item.direct&&item.peer).map(item=>[item.peer!.id,item])),[groups]);
  const contactRows=useMemo(()=>{
    const rows=new Map(contactMap);
    for(const item of groups)if(item.direct&&item.peer&&!rows.has(item.peer.id))rows.set(item.peer.id,item.peer);
    return [...rows.values()].filter(person=>matchesContact(person,normalize(chatQuery))).sort((a,b)=>
      newest(directByPerson.get(b.id)).localeCompare(newest(directByPerson.get(a.id)))||a.name.localeCompare(b.name,"es"));
  },[contactMap,groups,chatQuery,directByPerson]);
  const peer=group?.peer?(contactMap.get(group.peer.id)??group.peer):undefined;

  useEffect(()=>{setGroups(previous=>{
    const current=activeRef.current;
    if(!current||initial.some(item=>item.id===current))return initial;
    const opened=previous.find(item=>item.id===current);
    return opened?[...initial,opened]:initial;
  });},[initial]);
  useEffect(()=>{
    let live=true;
    void socialRequest(profile,"list").then(({groups=[]})=>{if(live)setGroups(groups);}).catch(()=>{});
    void socialRequest(profile,"directory").then(({users=[]})=>{if(live)setContacts(users);}).catch(cause=>{if(live){setError((cause as Error).message);setContacts([]);}});
    return()=>{live=false;};
  },[profile]);
  useLayoutEffect(()=>{
    if(!fullPage)return;
    const app=root.current?.closest<HTMLElement>(".prisma-app");
    if(!app)return;
    function resize(){
      const viewport=window.visualViewport;
      app!.style.setProperty("--luma-chat-viewport-height",`${viewport?.height??window.innerHeight}px`);
      app!.style.setProperty("--luma-chat-viewport-offset",`${viewport?.offsetTop??0}px`);
      app!.dataset.chatKeyboard=String(!!viewport&&window.innerHeight-viewport.height>140);
    }
    resize();window.addEventListener("resize",resize);window.visualViewport?.addEventListener("resize",resize);window.visualViewport?.addEventListener("scroll",resize);
    return()=>{window.removeEventListener("resize",resize);window.visualViewport?.removeEventListener("resize",resize);window.visualViewport?.removeEventListener("scroll",resize);app.style.removeProperty("--luma-chat-viewport-height");app.style.removeProperty("--luma-chat-viewport-offset");delete app.dataset.chatKeyboard;};
  },[fullPage]);
  useEffect(()=>{
    const latest=messages.at(-1)?.at;
    if(!group||!latest||latest<=lastRead(profile,group.id))return;
    localStorage.setItem(READ_PREFIX+profile+":"+group.id,latest);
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
    void load();const timer=setInterval(load,2500);
    document.addEventListener("visibilitychange",load);
    return()=>{live=false;clearInterval(timer);document.removeEventListener("visibilitychange",load);};
  },[profile,active]);

  async function refresh(){const {groups=[]}=await socialRequest(profile,"list");setGroups(groups);return groups;}
  async function run(operation:()=>Promise<void>){
    if(busyRef.current)return;busyRef.current=true;setError("");setBusy(true);
    try{await operation();}catch(cause){setError((cause as Error).message);}
    finally{busyRef.current=false;setBusy(false);}
  }
  function open(id?:string){setActive(id);setMessages([]);setInviting(false);setSent([]);setError("");}
  function openContact(person:SocialPerson){
    const existing=directByPerson.get(person.id);
    if(existing){open(existing.id);return;}
    void run(async()=>{
      const result=await socialRequest(profile,"direct",{person:person.id});
      if(!result.group)throw Error("No se pudo abrir la conversación.");
      await refresh();open(result.group);
    });
  }
  function cancelCreate(){setCreating(false);setName("");setSelectedPeople([]);setChatQuery("");}
  function toggleContact(id:string){setSelectedPeople(previous=>previous.includes(id)?previous.filter(item=>item!==id):previous.length<20?[...previous,id]:previous);}
  const waiting=!!active&&!group;
  return <section ref={root} className="family-panel luma-groups" data-conversation={Boolean(active)} data-full-page={fullPage} aria-busy={busy}>
    {!active?<>
      {fullPage&&<header className="luma-message-heading">
        <button className="luma-chat-back" type="button" aria-label="Volver" onClick={()=>creating?cancelCreate():onClose?.()}><ArrowLeft size={22}/></button>
        <h1>{creating?"Nuevo grupo":"Mensajes"}</h1>
        {!creating&&<button className="luma-chat-new" type="button" aria-label="Crear grupo" onClick={()=>{setCreating(true);setChatQuery("");}}><UserRoundPlus size={21}/></button>}
      </header>}
      {!creating&&<nav className="family-actions luma-chat-tabs" aria-label="Secciones de mensajes">
        <button className={mode==="contacts"?"family-primary":""} aria-pressed={mode==="contacts"} onClick={()=>{setMode("contacts");setChatQuery("");}}>Contactos</button>
        <button className={mode==="groups"?"family-primary":""} aria-pressed={mode==="groups"} onClick={()=>{setMode("groups");setChatQuery("");}}>Grupos</button>
        <button className={mode==="inbox"?"family-primary":""} aria-pressed={mode==="inbox"} onClick={()=>setMode("inbox")}><Bell size={15}/> Invitaciones <Unread count={invites.length}/></button>
      </nav>}
      {error&&<p className="family-feedback profile-error" role="alert">{error}</p>}
      {creating?<form className="luma-create-group" onSubmit={event=>{
        event.preventDefault();void run(async()=>{
          const result=await socialRequest(profile,"create",{name,people:selectedPeople});
          if(!result.group)throw Error("No se pudo crear el grupo.");
          await refresh();cancelCreate();setMode("groups");open(result.group);
        });
      }}>
        <input aria-label="Nombre del grupo" placeholder="Nombre del grupo" required maxLength={60} value={name} onChange={event=>setName(event.target.value)}/>
        <label className="luma-contact-search"><Search size={17}/><input type="search" placeholder="Buscar contactos" aria-label="Buscar contactos para el grupo" value={chatQuery} onChange={event=>setChatQuery(event.target.value)}/></label>
        <div className="luma-conversation-list">{contactRows.map(person=><button type="button" className="group-room" key={person.id} aria-pressed={selectedPeople.includes(person.id)} disabled={selectedPeople.length>=20&&!selectedPeople.includes(person.id)} onClick={()=>toggleContact(person.id)}>
          <ContactAvatar person={person}/><span className="luma-group-copy"><strong>{person.name}</strong>{person.loginName&&<small>@{person.loginName}</small>}</span><span className="luma-select-contact" data-selected={selectedPeople.includes(person.id)}>{selectedPeople.includes(person.id)&&<Check size={17}/>}</span>
        </button>)}</div>
        <footer className="luma-create-footer"><button type="button" onClick={cancelCreate}>Cancelar</button><button type="submit" className="family-primary" disabled={busy||!name.trim()||!selectedPeople.length}>Crear grupo{selectedPeople.length?` (${selectedPeople.length})`:""}</button></footer>
      </form>:<>
        {mode!=="inbox"&&<label className="luma-contact-search"><Search size={17}/><input type="search" aria-label="Buscar conversaciones" placeholder="Buscar por nombre o usuario" value={chatQuery} onChange={event=>setChatQuery(event.target.value)}/></label>}
        {share&&<p className="luma-share-note">Elige dónde compartir {share.name}.</p>}
        <div className="luma-conversation-list">
        {mode==="contacts"&&<>
          {contacts===undefined?<p role="status" className="muted">Cargando contactos…</p>:!contactRows.length?<p className="muted">{chatQuery?"No se encontraron contactos.":"Todavía no hay otros perfiles disponibles."}</p>:null}
          {contactRows.map(person=>{
            const direct=directByPerson.get(person.id);
            return <button type="button" className="group-room" key={person.id} disabled={busy} onClick={()=>openContact(person)}>
              <ContactAvatar person={person}/><span className="luma-group-copy"><strong>{person.name}</strong><small>{person.loginName?`@${person.loginName}`:"Contacto"}</small></span><Unread count={direct?groupUnread(profile,direct):0}/><ChevronRight size={16} className="luma-contact-chevron"/>
            </button>;
          })}
        </>}
        {mode==="groups"&&<>
          {groups.filter(item=>item.accepted&&!item.direct&&normalize(item.name).includes(normalize(chatQuery))).sort((a,b)=>newest(b).localeCompare(newest(a))).map(item=><button type="button" className="group-room" key={item.id} disabled={busy} onClick={()=>open(item.id)}>
            <span className="luma-group-avatar"><UsersRound size={21}/></span><span className="luma-group-copy"><strong>{item.name}</strong><small>Grupo</small></span><Unread count={groupUnread(profile,item)}/><ChevronRight size={16} className="luma-contact-chevron"/>
          </button>)}
          <button type="button" className="luma-new-group-row" onClick={()=>{setCreating(true);setChatQuery("");}}><Plus size={18}/> Crear grupo con contactos</button>
        </>}
        {mode==="inbox"&&<>
          {!invites.length&&<p className="muted">No tienes invitaciones pendientes.</p>}
          {invites.map(item=><article className="group-room" key={item.id}><span className="luma-group-avatar"><UsersRound size={21}/></span><div className="luma-group-copy"><strong>{item.name}</strong><small>Invitación de {item.ownerName}</small></div><div className="family-actions"><button className="family-primary" disabled={busy} onClick={()=>void run(async()=>{await socialRequest(profile,"accept",{group:item.id});await refresh();open(item.id);})}>Aceptar</button><button disabled={busy} onClick={()=>void run(async()=>{await socialRequest(profile,"leave",{group:item.id});await refresh();})}>Rechazar</button></div></article>)}
        </>}
        </div>
        {!fullPage&&mode!=="groups"&&<button type="button" className="luma-new-group-row" onClick={()=>{setCreating(true);setChatQuery("");}}><Plus size={18}/> Crear grupo</button>}
      </>}
    </>:<>
      <header className="luma-conversation-header">
        <button type="button" className="luma-chat-back" aria-label="Volver a contactos" onClick={()=>open()}><ArrowLeft size={22}/></button>
        {peer?<button type="button" className="luma-conversation-person" disabled={!onOpenProfile} onClick={()=>onOpenProfile?.(peer.id)} aria-label={"Ver perfil de "+peer.name}>
          <ContactAvatar person={peer}/><span className="luma-group-copy"><strong>{peer.name}</strong>{peer.loginName&&<small>@{peer.loginName}</small>}</span>
        </button>:<><span className="luma-group-avatar"><UsersRound size={21}/></span><span className="luma-group-copy"><strong>{group?.name||"Conversación"}</strong></span></>}
        {group&&!group.direct&&(group.owner===profile?<button disabled={busy} type="button" aria-label="Invitar contactos" className="luma-chat-new" onClick={()=>setInviting(value=>!value)}><UserRoundPlus size={21}/></button>:<button disabled={busy} type="button" onClick={()=>void run(async()=>{await socialRequest(profile,"leave",{group:active});await refresh();open();})}>Salir</button>)}
      </header>
      {error&&<p className="family-feedback profile-error" role="alert">{error}</p>}
      {inviting&&<section aria-label="Invitar contactos" className="group-directory">{contacts?.map(person=><div className="group-room" key={person.id}><ContactAvatar person={person}/><span className="luma-group-copy"><strong>{person.name}</strong>{person.loginName&&<small>@{person.loginName}</small>}</span><button disabled={busy||sent.includes(person.id)} onClick={()=>void run(async()=>{await socialRequest(profile,"invite",{group:active,person:person.id});setSent(old=>[...old,person.id]);})}>{sent.includes(person.id)?<Check size={17}/>:"Invitar"}</button></div>)}</section>}
      {waiting?<p role="status" className="muted">Abriendo conversación…</p>:<LumaChat key={active} profile={profile} messages={messages} onOpenProfile={onOpenProfile} episode={share} onRemoveEpisode={()=>setShare(undefined)} onEpisode={openEpisode}
        react={async(message,emoji)=>{const data=await socialRequest(profile,"react",{group:active,message,emoji});messageVersion.current++;setMessages(data.messages??[]);}}
        send={async(text,reply)=>{const data=await socialRequest(profile,"send",{group:active,text,reply,episode:share});messageVersion.current++;setMessages(data.messages??[]);setShare(undefined);}}/>}
    </>}
  </section>;
}

export function Unread({count}:{count:number}){
  return count>0?<i key={count} className="luma-unread" aria-label={`${count} sin leer`}>{count>99?"99+":count}</i>:null;
}
