"use client";

import {useEffect,useRef,useState,type FormEvent,type PointerEvent} from "react";
import {ArrowDown,Reply,Send,Smile,SmilePlus,X} from "lucide-react";
import {chatBody,chatSound,reactions,readChatBody} from "@/lib/luma/chat";
import {rememberGif,resolveGif,searchGifs,type GiphyGif} from "@/lib/luma/chat-giphy";
import type {SharedEpisode,SocialMessage} from "@/lib/luma/social-client";
import LumaEmojiPicker from "./LumaEmojiPicker";

function Gif({id}:{id:string}){
  const [gif,setGif]=useState<GiphyGif>();
  useEffect(()=>{
    const abort=new AbortController();
    void resolveGif(id,abort.signal).then(result=>{if(!abort.signal.aborted)setGif(result);}).catch(()=>{});
    return ()=>abort.abort();
  },[id]);
  if(!gif)return <span className="muted">GIF de GIPHY</span>;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  return <img className="luma-chat-gif" src={reduced?gif.still:gif.src} alt={gif.title} loading="lazy" referrerPolicy="no-referrer"/>;
}

export default function LumaChat({profile,messages,episode,onRemoveEpisode,onEpisode,send,react,onOpenProfile}:{
  profile:string;messages:SocialMessage[];episode?:SharedEpisode;
  onOpenProfile?:(id:string)=>void;onRemoveEpisode?:()=>void;onEpisode?:(item:SharedEpisode)=>void;
  send:(body:string,reply?:string)=>Promise<void>;
  react?:(id:string,emoji:string)=>Promise<void>;
}){
  const [text,setText]=useState("");
  const [reply,setReply]=useState<SocialMessage>();
  const [picker,setPicker]=useState<"emoji"|"gif">();
  const [search,setSearch]=useState("");
  const [results,setResults]=useState<GiphyGif[]>([]);
  const [gifStatus,setGifStatus]=useState("");
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const log=useRef<HTMLDivElement>(null);
  const followLatest=useRef(true);
  const [newMessages,setNewMessages]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const busy=useRef(false);
  const gesture=useRef<{id:number;x:number;y:number;node:HTMLElement;delta:number}|null>(null);
  const [reactionMenu,setReactionMenu]=useState<string>();
  const last=messages.at(-1)?.id;

  useEffect(()=>{
    const box=log.current;
    if(box){
      if(followLatest.current||messages.at(-1)?.author===profile){box.scrollTop=box.scrollHeight;setNewMessages(false);}
      else setNewMessages(true);
    }
  },[last]);
  useEffect(()=>{
    if(picker!=="gif")return;
    const abort=new AbortController();
    const delay=setTimeout(()=>{
      setGifStatus("Buscando…");
      void searchGifs(search.trim(),abort.signal).then(items=>{
        if(abort.signal.aborted)return;
        setResults(items);setGifStatus(items.length?"":"Sin resultados");
      }).catch(cause=>{if(!abort.signal.aborted){setResults([]);setGifStatus((cause as Error).message);}});
    },350);
    return ()=>{clearTimeout(delay);abort.abort();};
  },[picker,search]);

  async function post(gif?:GiphyGif){
    if(busy.current||(!text.trim()&&!gif&&!episode))return;
    busy.current=true;
    setPending(true);setError("");
    try{
      await send(chatBody(gif?"":text,gif?.id),reply?.id);
      if(!gif)setText("");
      setReply(undefined);setPicker(undefined);chatSound("send");
    }catch(cause){setError((cause as Error).message);}
    finally{busy.current=false;setPending(false);}
  }
  function submit(event:FormEvent){event.preventDefault();void post();}
  function startReply(message:SocialMessage){
    setReply(message);setReactionMenu(undefined);input.current?.focus({preventScroll:true});
  }
  function finishSwipe(event:PointerEvent,message:SocialMessage){
    const drag=gesture.current;
    if(!drag||drag.id!==event.pointerId)return;
    gesture.current=null;
    drag.node.style.removeProperty("--swipe");
    if(event.type==="pointerup"&&Math.abs(drag.delta)>=45)startReply(message);
  }
  async function reactTo(id:string,emoji:string){
    try{await react?.(id,emoji);setReactionMenu(undefined);chatSound("reaction");}
    catch(cause){setError((cause as Error).message);}
  }
  return <section className="luma-chat" aria-label="Chat">
    <div ref={log} className="luma-chat-log" role="log" onScroll={event=>{
      const box=event.currentTarget;followLatest.current=box.scrollHeight-box.scrollTop-box.clientHeight<70;
      if(followLatest.current)setNewMessages(false);
    }}>
      {!messages.length&&<p className="muted">Aún no hay mensajes.</p>}
      {messages.map(message=>{
        const {gif:id,text:body}=readChatBody(message.text);
        return <article className="luma-chat-message" key={message.id} data-own={message.author===profile}>
          <div className="luma-chat-author">{onOpenProfile?<button type="button" className="luma-chat-author-name" onClick={()=>onOpenProfile(message.author)}>{message.name}</button>:message.name} · {new Date(message.at).toLocaleTimeString("es-MX",{hour:"2-digit",minute:"2-digit"})}
            <button type="button" aria-label={`Responder a ${message.name}`} onClick={()=>startReply(message)}><Reply size={14}/></button>
            {react&&<button type="button" aria-label={`Reaccionar al mensaje de ${message.name}`} aria-expanded={reactionMenu===message.id}
              onClick={()=>setReactionMenu(previous=>previous===message.id?undefined:message.id)}><SmilePlus size={14}/></button>}
          </div>
          <div className="luma-chat-bubble" data-gif={!!id&&!body&&!message.quote}
            onPointerDown={event=>{
              if(event.button!==0||(event.target as Element).closest("button"))return;
              gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY,node:event.currentTarget,delta:0};
            }}
            onPointerMove={event=>{
              const drag=gesture.current;
              if(!drag||drag.id!==event.pointerId)return;
              const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
              if(!drag.delta&&Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx)){finishSwipe(event,message);return;}
              if(!drag.delta&&Math.abs(dx)<10)return;
              if(!event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.setPointerCapture(event.pointerId);
              drag.delta=Math.max(-60,Math.min(60,dx));
              event.currentTarget.style.setProperty("--swipe",drag.delta+"px");
            }}
            onPointerUp={event=>finishSwipe(event,message)} onPointerCancel={event=>finishSwipe(event,message)}
            onLostPointerCapture={event=>finishSwipe(event,message)}>
            {message.quote&&<blockquote>{readChatBody(message.quote).gif?"GIF de GIPHY":message.quote}</blockquote>}
            {id&&<Gif id={id}/>}
            {body&&<p>{body}</p>}
            {message.episode&&<button type="button" onClick={()=>onEpisode?.(message.episode!)}>{message.episode.title} · {message.episode.name}</button>}
          </div>
          {!!message.reactions?.length&&<div className="luma-reactions">{message.reactions.map(item=><button key={item.emoji} type="button"
            aria-pressed={item.own} onClick={()=>void reactTo(message.id,item.emoji)}>{item.emoji} {item.count}</button>)}</div>}
          {reactionMenu===message.id&&<div className="luma-reactions luma-reaction-picker" aria-label="Elige una reacción">
            {reactions.map(emoji=><button type="button" key={emoji} onClick={()=>void reactTo(message.id,emoji)}>{emoji}</button>)}
          </div>}
        </article>;
      })}
    </div>
    <div className="luma-chat-controls">
    {error&&<p role="alert">{error}</p>}
    {reply&&<div className="luma-chat-context luma-chat-reply-context"><Reply size={16}/><span><strong>{reply.name}</strong><small>{readChatBody(reply.text).text||"Mensaje"}</small></span><button aria-label="Cancelar respuesta" onClick={()=>setReply(undefined)}><X size={15}/></button></div>}
    {episode&&<div className="luma-chat-context"><span className="luma-chat-context-title">{episode.title} · {episode.name}</span><button aria-label="Quitar episodio" onClick={onRemoveEpisode}><X size={15}/></button></div>}
    {picker==="emoji"&&<LumaEmojiPicker select={emoji=>{
      const position=input.current?.selectionStart??text.length;
      const end=input.current?.selectionEnd??position;
      setText(value=>value.length-end+position+emoji.length<=550?value.slice(0,position)+emoji+value.slice(end):value);
      requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(position+emoji.length,position+emoji.length);});
    }}/>}
    {picker==="gif"&&<div className="luma-chat-picker">
      <input aria-label="Buscar GIF" placeholder="Buscar GIF" maxLength={80} value={search} onChange={event=>setSearch(event.target.value)}/>
      {gifStatus&&<small role="status">{gifStatus}</small>}
      <div className="luma-chat-gifs">{results.map(item=><button key={item.id} disabled={pending} aria-label={`Enviar ${item.title}`} onClick={()=>{
        rememberGif(item);void post(item);
      }}><img src={item.still} alt="" loading="lazy" referrerPolicy="no-referrer"/></button>)}</div>
      <small>Powered by GIPHY</small>
    </div>}
    {newMessages&&<button type="button" className="luma-chat-latest" onClick={()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;setNewMessages(false);}}><ArrowDown size={15}/> Nuevos mensajes</button>}
    <form className="luma-chat-composer" onSubmit={submit}>
      <input ref={input} aria-label="Mensaje" placeholder="Escribe un mensaje…" maxLength={550} value={text} onChange={event=>setText(event.target.value)}/>
      <button type="button" aria-pressed={picker==="gif"} onClick={()=>setPicker(picker==="gif"?undefined:"gif")}>GIF</button>
      <button type="button" aria-label="Emojis" aria-pressed={picker==="emoji"} onClick={()=>setPicker(picker==="emoji"?undefined:"emoji")}><Smile size={18}/></button>
      <button type="submit" aria-label="Enviar" disabled={pending||!text.trim()&&!episode}><Send size={17}/></button>
    </form>
    </div>
  </section>;
}
