"use client";

import {useEffect, useState, type FormEvent} from "react";
import {ArrowLeft, Bookmark, Clock3, Film, Heart, MessageCircle, Plus, Search, Send, Trash2, UserRound, UsersRound, X} from "lucide-react";
import {ProfileAvatar} from "./ProfileAvatar";
import {LiquidSwitch} from "./PrismaNavigation";
import {communityMedia, communityRequest, type CommunityMedia, type CommunityPerson, type CommunityPost} from "@/lib/luma/community";
import type {Media, Profile, Progress} from "@/lib/types";

const tabs = [{value:"activity",label:"Actividad"},{value:"following",label:"Siguiendo"},{value:"people",label:"Personas"},{value:"mine",label:"Mi perfil"}] as const;
type Tab = typeof tabs[number]["value"];
const formatDate = new Intl.DateTimeFormat("es-MX",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const timeLabel = (seconds:number) => [Math.floor(seconds/60),String(seconds%60).padStart(2,"0")].join(":");
const episodeLabel = (media:CommunityMedia) => media.episode ? "T"+media.season+" · E"+media.episode : media.type==="movie"?"Película":"Serie";

function MediaCard({media,onOpen,feature=false}:{media:CommunityMedia;onOpen:(media:CommunityMedia)=>void;feature?:boolean}){
  const backdrop=feature?media.backdrop:undefined;
  return <button type="button" className={"community-media"+(backdrop?" community-media-feature":"")} onClick={()=>onOpen(media)}>
    {backdrop||media.poster?<img src={backdrop||media.poster} alt="" loading="lazy" decoding="async"/>:<Film size={24}/>}
    <span><strong>{media.title}</strong><small>{[media.year,episodeLabel(media)].filter(Boolean).join(" · ")}</small>
      {media.seconds!==undefined&&<small><Clock3 size={13}/> Escena en {timeLabel(media.seconds)}</small>}</span>
  </button>;
}

type Props = {
  profile:Profile;
  watchlist:Media[];
  progress:Progress[];
  onProfiles:()=>void;
  onOpen:(media:CommunityMedia)=>void;
};

export default function Community({profile,watchlist,progress,onProfiles,onOpen}:Props){
  const [tab,setTab]=useState<Tab>("activity");
  const [viewId,setViewId]=useState<string>();
  const [person,setPerson]=useState<CommunityPerson>();
  const [people,setPeople]=useState<Profile[]>([]);
  const [scope,setScope]=useState<"followers"|"following">();
  const [query,setQuery]=useState("");
  const [posts,setPosts]=useState<CommunityPost[]>([]);
  const [replyPost,setReplyPost]=useState<CommunityPost>();
  const [cursor,setCursor]=useState<string>();
  const [hasMore,setHasMore]=useState(false);
  const [revision,refresh]=useState(0);
  const [visible,setVisible]=useState<boolean>();
  const [listPublic,setListPublic]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [body,setBody]=useState("");
  const [replyBody,setReplyBody]=useState("");
  const [showAttach,setShowAttach]=useState(false);
  const [attachment,setAttachment]=useState<CommunityMedia>();
  const [episodeInput,setEpisodeInput]=useState({season:"",episode:""});
  const [scene,setScene]=useState(false);
  const [sceneTime,setSceneTime]=useState("");
  const canUse=Boolean(profile.cloud&&profile.loginName);

  useEffect(()=>{
    if(!canUse)return;
    let current=true;
    void communityRequest(profile.id,"status").then(data=>{
      if(current){setVisible(Boolean(data.visible));setListPublic(Boolean(data.listPublic));}
    }).catch(err=>{if(current)setError(err.message);});
    return()=>{current=false;};
  },[canUse,profile.id,revision]);

  useEffect(()=>{
    if(!canUse||(viewId===profile.id&&!visible))return;
    let current=true;
    const peopleMode=(tab==="people"&&!viewId)||Boolean(scope);
    const operation=peopleMode?"people":replyPost?"thread":viewId?"profile":"feed";
    const values=peopleMode?{query,target:viewId,scope}:replyPost?{postId:replyPost.id,before:cursor}:
      viewId?{target:viewId,before:cursor}:{scope:tab,before:cursor};
    setLoading(true);
    if(!cursor){setPosts([]);setHasMore(false);}
    if(!viewId)setPerson(undefined);
    const timer=window.setTimeout(()=>{
      void communityRequest(profile.id,operation,values).then(data=>{
        if(!current)return;
        if(peopleMode)setPeople(data.people??[]);
        if(data.person)setPerson(data.person);
        if(data.posts){
          const incoming=data.posts;
          setPosts(previous=>cursor?[...previous,...incoming.filter(post=>!previous.some(item=>item.id===post.id))]:incoming);
          setHasMore(incoming.length===24);
        }
      }).catch(err=>{if(current)setError(err.message);}).finally(()=>{if(current)setLoading(false);});
    },peopleMode&&query?200:0);
    return()=>{current=false;window.clearTimeout(timer);};
  },[canUse,profile.id,tab,viewId,query,scope,replyPost?.id,cursor,revision,visible]);

  function navigate(next:Tab,target?:string){
    setTab(next);setViewId(target??(next==="mine"?profile.id:undefined));
    setScope(undefined);setQuery("");setReplyPost(undefined);setReplyBody("");
    setPerson(undefined);setPeople([]);setError("");setPosts([]);setCursor(undefined);
    refresh(value=>value+1);
  }
  function run(task:()=>Promise<unknown>){
    if(busy)return;
    setBusy(true);setError("");
    void task().then(()=>{
      setCursor(undefined);
      refresh(value=>value+1);
    }).catch(err=>setError(err.message)).finally(()=>setBusy(false));
  }
  function updatePreferences(values:{visible?:boolean;listPublic?:boolean}){
    run(async()=>{
      const data=await communityRequest(profile.id,"preferences",values);
      setVisible(Boolean(data.visible));setListPublic(Boolean(data.listPublic));
    });
  }
  function publish(event:FormEvent,reply=false){
    event.preventDefault();
    const seconds=sceneTime.includes(":")?sceneTime.split(":").reduce((total,value)=>total*60+Number(value),0):Number(sceneTime);
    if(!reply&&scene&&(!/^\d{1,5}(?::[0-5]\d)?$/.test(sceneTime)||seconds>99999)){
      setError("Escribe el momento de la escena en minutos y segundos, por ejemplo 12:34.");return;
    }
    const season=episodeInput.season?Number(episodeInput.season):attachment?.season;
    const episode=episodeInput.episode?Number(episodeInput.episode):attachment?.episode;
    if(!reply&&attachment?.type==="tv"&&(episodeInput.season||episodeInput.episode)&&
      (season===undefined||episode===undefined||!Number.isInteger(season)||!Number.isInteger(episode)||season<0||season>9999||episode<1||episode>999999)){
      setError("Escribe una temporada y un episodio válidos.");return;
    }
    run(async()=>{
      await communityRequest(profile.id,"publish",reply?{text:replyBody,postId:replyPost!.id}:{
        text:body,media:attachment?{...attachment,season,episode,seconds:scene?seconds:undefined}:undefined,
      });
      if(reply)setReplyBody("");
      else {setBody("");setAttachment(undefined);setShowAttach(false);setScene(false);setSceneTime("");}
    });
  }
  function attach(media:CommunityMedia,seconds?:number){
    setEpisodeInput({season:"",episode:""});
    setAttachment(media);setShowAttach(false);setScene(false);
    setSceneTime(seconds===undefined?"":timeLabel(Math.min(99999,Math.floor(seconds))));
  }
  function showThread(post:CommunityPost){
    setReplyPost(post);setReplyBody("");setCursor(undefined);setHasMore(false);setError("");setPosts([]);
  }
  function updatePost(post:CommunityPost,operation:"like"|"unlike"|"remove"){
    run(async()=>{
      await communityRequest(profile.id,operation,{postId:post.id});
      if(replyPost?.id===post.id){
        if(operation==="remove"){setReplyPost(undefined);return;}
        setReplyPost({...post,liked:operation==="like",likes:post.likes+(operation==="like"?1:-1)});
      }
    });
  }

  function renderPost(post:CommunityPost, isReply=false){
    return <article key={post.id} className="community-post">
      <header>
        <button type="button" className="community-identity" onClick={()=>navigate(post.author.id===profile.id?"mine":"people",post.author.id)}>
          <ProfileAvatar profile={post.author}/><span><strong>{post.author.name}</strong><small>@{post.author.loginName}</small></span>
        </button>
        <time dateTime={post.createdAt}>{formatDate.format(new Date(post.createdAt))}</time>
        {post.author.id===profile.id&&visible&&<button className="community-icon" type="button" aria-label="Eliminar publicación"
          disabled={busy} onClick={()=>updatePost(post,"remove")}><Trash2 size={16}/></button>}
      </header>
      <p>{post.text}</p>
      {post.media&&<MediaCard media={post.media} onOpen={onOpen} feature/>}
      {!isReply&&<footer>
        <button type="button" className="community-icon" aria-label={post.liked?"Quitar Me gusta":"Me gusta"} aria-pressed={post.liked}
          disabled={busy||!visible} onClick={()=>updatePost(post,post.liked?"unlike":"like")}><Heart size={17}/>{post.likes}</button>
        {!replyPost&&<button type="button" className="community-icon" aria-label={post.replies+" respuestas"}
          onClick={()=>showThread(post)}><MessageCircle size={17}/>{post.replies}</button>}
      </footer>}
    </article>;
  }

  const viewingPeople=Boolean(scope)||(tab==="people"&&!viewId);
  const writing=visible&&(tab==="activity"||tab==="following")&&!viewId&&!replyPost;
  const ownCard=viewId===profile.id;
  const savedChoices=watchlist.slice(0,24);
  const recentChoices=progress.filter(record=>record.media.type==="movie"||(record.episode&&record.season!==undefined)).slice(0,15);

  return <main className="community-page">
    <header className="community-heading">
      <div><h1>Comunidad</h1><p>Lo que estamos viendo y lo que nos dejó pensando.</p></div>
      <button type="button" className="community-button secondary" onClick={()=>navigate("mine")}><UserRound size={18}/> Mi perfil</button>
    </header>
    {!canUse?<section className="community-empty"><UsersRound size={26}/><h2>Entra con tu perfil de Luma</h2><p>Necesitas un usuario y un PIN para participar en Comunidad.</p>
      <button type="button" className="community-button" onClick={onProfiles}>Abrir perfiles</button></section>:<>
      <LiquidSwitch className="community-tabs" label="Comunidad" options={tabs} value={tab} onChange={next=>navigate(next)}/>
      {error&&<div className="community-error" role="alert">{error}<button type="button" className="community-icon" aria-label="Cerrar aviso" onClick={()=>setError("")}><X size={16}/></button></div>}
      {visible===false&&<section className="community-invite">
        <div><strong>Únete a Comunidad</strong><p>Tu nombre, usuario, avatar y publicaciones serán visibles para perfiles de Luma. Tú eliges si compartes Mi lista.</p></div>
        <button type="button" className="community-button" disabled={busy} onClick={()=>updatePreferences({visible:true})}>Activar mi perfil</button>
      </section>}
      {(replyPost||scope||(viewId&&!ownCard))&&<button type="button" className="community-button secondary community-back" onClick={()=>{
        if(scope){setScope(undefined);setQuery("");return;}
        if(replyPost){setReplyPost(undefined);setCursor(undefined);return;}
        navigate("people");
      }}><ArrowLeft size={18}/> Volver</button>}
      {viewId&&person&&!scope&&<section className="community-profile">
        <div className="community-profile-top">
          <ProfileAvatar profile={person}/><div><h2>{person.name}</h2><p>@{person.loginName}</p></div>
          {!ownCard&&visible&&<button type="button" className={"community-button"+(person.isFollowing?" secondary":"")} disabled={busy}
            onClick={()=>run(()=>communityRequest(profile.id,person.isFollowing?"unfollow":"follow",{target:person.id}))}>{person.isFollowing?"Dejar de seguir":"Seguir"}</button>}
        </div>
        <div className="community-counts">
          <button type="button" className="community-icon" onClick={()=>setScope("followers")}><b>{person.followers}</b> Seguidores</button>
          <button type="button" className="community-icon" onClick={()=>setScope("following")}><b>{person.following}</b> Siguiendo</button>
        </div>
        {ownCard&&<div className="community-privacy">
          <label><span><strong>Hacer pública Mi lista</strong><small>Comparte hasta 60 títulos. Tu historial sigue siendo privado.</small></span>
            <input type="checkbox" role="switch" checked={listPublic} disabled={busy} onChange={event=>updatePreferences({listPublic:event.target.checked})}/></label>
          <label><span><strong>Perfil visible en Comunidad</strong><small>También controla la visibilidad de tus publicaciones.</small></span>
            <input type="checkbox" role="switch" checked={Boolean(visible)} disabled={busy} onChange={event=>updatePreferences({visible:event.target.checked})}/></label>
        </div>}
        {person.watchlist&&<details className="community-list"><summary><Bookmark size={17}/> Mi lista <small>{person.watchlist.length}</small></summary>
          {person.watchlist.length?<div>{person.watchlist.map(media=><MediaCard key={media.type+media.id} media={media} onOpen={onOpen}/>)}</div>:<p>Todavía no hay títulos en la lista.</p>}</details>}
      </section>}
      {viewingPeople&&<section className="community-people">
        {scope&&<h2>{scope==="followers"?"Seguidores":"Siguiendo"}</h2>}
        <label className="community-search"><Search size={18}/><input type="search" aria-label="Buscar por nombre o usuario"
          placeholder="Buscar por nombre o @usuario" value={query} maxLength={32} onChange={event=>setQuery(event.target.value)}/></label>
        {people.map(item=><button type="button" key={item.id} className="community-identity" onClick={()=>navigate(item.id===profile.id?"mine":"people",item.id)}>
          <ProfileAvatar profile={item}/><span><strong>{item.name}</strong><small>@{item.loginName}</small></span></button>)}
        {!loading&&!people.length&&!error&&<p>Por ahora no hay perfiles para mostrar.</p>}
      </section>}
      {writing&&<form className="community-composer" onSubmit={event=>publish(event)}>
        <div><ProfileAvatar profile={profile}/><textarea aria-label="Escribe tu publicación" placeholder="¿Qué te pareció lo que viste?" value={body}
          onChange={event=>setBody(event.target.value)} maxLength={600} rows={2}/></div>
        {attachment&&<div className="community-attached"><span><strong>{attachment.title}</strong><small>{episodeLabel(attachment)}</small></span>
          <button type="button" className="community-icon" aria-label="Quitar título" onClick={()=>{setAttachment(undefined);setScene(false);}}><X size={17}/></button>
          {attachment.type==="tv"&&!attachment.episode&&<div className="community-episode">
            <input type="number" min="0" max="9999" aria-label="Temporada" placeholder="Temporada" value={episodeInput.season}
              onChange={event=>setEpisodeInput({...episodeInput,season:event.target.value})}/>
            <input type="number" min="1" max="999999" aria-label="Episodio" placeholder="Episodio" value={episodeInput.episode}
              onChange={event=>setEpisodeInput({...episodeInput,episode:event.target.value})}/>
          </div>}
          {(attachment.type==="movie"||attachment.episode||(episodeInput.season&&episodeInput.episode))&&<label><input type="checkbox" checked={scene} onChange={event=>setScene(event.target.checked)}/> Añadir momento de la escena</label>}
          {scene&&<input className="community-time" aria-label="Momento de la escena" placeholder="12:34" value={sceneTime} maxLength={8} onChange={event=>setSceneTime(event.target.value)}/>}
        </div>}
        {showAttach&&<div className="community-attachment-menu">
          {!!recentChoices.length&&<><h3>Vistos recientemente</h3>{recentChoices.map(record=><button key={record.key} type="button"
            onClick={()=>attach({...communityMedia(record.media),season:record.season,episode:record.episode},record.seconds)}>{record.media.title}
            <small>{episodeLabel({...communityMedia(record.media),season:record.season,episode:record.episode})}</small></button>)}</>}
          {!!savedChoices.length&&<><h3>Mi lista</h3>{savedChoices.map(media=><button key={media.type+media.id} type="button" onClick={()=>attach(communityMedia(media))}>{media.title}</button>)}</>}
          {!recentChoices.length&&!savedChoices.length&&<p>Guarda un título en Mi lista o reproduce un episodio para adjuntarlo.</p>}
        </div>}
        <footer><button type="button" className="community-button secondary" aria-expanded={showAttach} onClick={()=>setShowAttach(!showAttach)}><Plus size={17}/> Adjuntar título</button>
          <span>{body.length}/600</span><button type="submit" className="community-button" disabled={busy||!body.trim()}><Send size={16}/> Publicar</button></footer>
      </form>}
      {replyPost&&<section className="community-thread">{renderPost(replyPost)}
        {visible&&<form className="community-reply" onSubmit={event=>publish(event,true)}><input aria-label="Escribe una respuesta" placeholder="Escribe una respuesta"
          value={replyBody} maxLength={600} onChange={event=>setReplyBody(event.target.value)}/>
          <button className="community-button" disabled={busy||!replyBody.trim()}><Send size={16}/> Responder</button></form>}
      </section>}
      {!viewingPeople&&<section className="community-feed" aria-label={replyPost?"Respuestas":"Publicaciones"}>
        {posts.map(post=>renderPost(post,Boolean(replyPost)))}
        {!loading&&!posts.length&&!error&&(!viewId||person)&&<div className="community-empty"><MessageCircle size={25}/>
          <h2>{replyPost?"Aún no hay respuestas":"Aún no hay publicaciones"}</h2>
          <p>{tab==="following"?"Sigue a alguien para ver sus publicaciones aquí.":"Las opiniones, episodios y escenas compartidas aparecerán aquí."}</p>
          {tab==="following"&&<button className="community-button secondary" onClick={()=>navigate("people")}>Buscar personas</button>}
        </div>}
        {hasMore&&<button type="button" className="community-button secondary" disabled={loading} onClick={()=>setCursor(posts.at(-1)?.createdAt)}>Cargar más</button>}
      </section>}
      {loading&&<p className="community-loading" role="status">Cargando…</p>}
    </>}
  </main>;
}
