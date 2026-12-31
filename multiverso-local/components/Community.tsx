"use client";

import {useEffect, useRef, useState, type FormEvent, type ReactNode} from "react";
import {ChevronRight,ArrowLeft, Bookmark, Clock3, Film, Heart, MessageCircle, Pencil, Plus, Search, Settings, Send, Sparkles, Trash2, UsersRound, X} from "lucide-react";
import {ProfileAvatar} from "./ProfileAvatar";
import ProfileShowcase from "./ProfileShowcase";
import {replyAsLumine} from "@/lib/luma/curator";
import {communityMedia, communityRequest, type CommunityMedia, type CommunityPerson, type CommunityPost, type CommunityUser} from "@/lib/luma/community";
import {findTitles} from "@/lib/luma/find-title";
import {episodePosition,latestByTitle,latestPositionFor,uniqueLibraryTitles} from "@/lib/watch-progress";
import type {Media, Profile, Progress} from "@/lib/types";

const tabs = [{value:"activity",label:"Para ti"},{value:"following",label:"Siguiendo"}] as const;
type Tab = "activity"|"following"|"people"|"mine";
const formatDate = new Intl.DateTimeFormat("es-MX",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const timeLabel = (seconds:number) => [Math.floor(seconds/60),String(seconds%60).padStart(2,"0")].join(":");
const episodeLabel = (media:CommunityMedia) => media.episode ? "T"+media.season+" · E"+media.episode : media.type==="movie"?"Película":"Serie";

function MediaCard({media,onOpen,feature=false}:{media:CommunityMedia;onOpen:(media:CommunityMedia)=>void;feature?:boolean}){
  const backdrop=feature?media.backdrop:undefined;
  return <button type="button" className={"community-media"+(backdrop?" community-media-feature":"")} onClick={()=>onOpen(media)}>
    {backdrop||media.poster?<img src={backdrop||media.poster} alt="" loading="lazy" decoding="async"/>:<span className="community-media-placeholder"><Film size={24}/></span>}
    <span><strong>{media.title}</strong><small>{[media.year,episodeLabel(media)].filter(Boolean).join(" · ")}</small>
      {media.seconds!==undefined&&<small><Clock3 size={13}/> Escena en {timeLabel(media.seconds)}</small>}</span>
  </button>;
}

function AttachmentResult({media,onChoose}:{media:CommunityMedia;onChoose:()=>void}){
  return <button type="button" className="community-title-result" onClick={onChoose}>
    {media.poster?<img src={media.poster} alt="" loading="lazy" decoding="async"/>:<span className="community-title-placeholder"><Film size={19}/></span>}
    <span className="community-title-copy"><strong>{media.title}</strong><small>{[media.year,episodeLabel(media)].filter(Boolean).join(" · ")}</small></span>
    <ChevronRight size={16} aria-hidden="true"/>
  </button>;
}

type Props = {
  profile:Profile;
  watchlist:Media[];
  progress:Progress[];
  onProfiles:()=>void;
  onOpen:(media:CommunityMedia)=>void;
  personal?:boolean;
  initialPersonId?:string;
  profileActions?:ReactNode;
  socialDisabled?:boolean;
};

export default function Community({profile,watchlist,progress,onProfiles,onOpen,personal=false,profileActions,socialDisabled=false,initialPersonId}:Props){
  const [tab,setTab]=useState<Tab>(personal?"mine":"activity");
  const [viewId,setViewId]=useState<string|undefined>(initialPersonId??(personal?profile.id:undefined));
  const [person,setPerson]=useState<CommunityPerson>();
  const [people,setPeople]=useState<CommunityUser[]>([]);
  const [scope,setScope]=useState<"followers"|"following">();
  const [query,setQuery]=useState("");
  const [posts,setPosts]=useState<CommunityPost[]>([]);
  const [botReplies,setBotReplies]=useState<CommunityPost[]>([]);
  const [lumineStatus,setLumineStatus]=useState("");
  const [replyPost,setReplyPost]=useState<CommunityPost>();
  const threadReturn=useRef<{posts:CommunityPost[];botReplies:CommunityPost[];more:boolean;scroll:number}|undefined>(undefined);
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
  const [titleQuery,setTitleQuery]=useState("");
  const [titleResults,setTitleResults]=useState<Media[]>([]);
  const [titleLoading,setTitleLoading]=useState(false);
  const [profileSection,setProfileSection]=useState<"posts"|"list"|"activity">("posts");
  const pendingLikes=useRef(new Set<string>());
  useEffect(()=>{
    if(!showAttach||titleQuery.trim().length<2){setTitleResults([]);setTitleLoading(false);return;}
    const abort=new AbortController();setTitleLoading(true);
    const timer=setTimeout(()=>void findTitles(titleQuery.trim(),1,abort.signal).then(result=>{
      if(!abort.signal.aborted)setTitleResults(result.items.map(hit=>hit.media).slice(0,18));
    }).catch(()=>{if(!abort.signal.aborted)setTitleResults([]);}).finally(()=>{if(!abort.signal.aborted)setTitleLoading(false);}),250);
    return()=>{clearTimeout(timer);abort.abort();};
  },[showAttach,titleQuery]);
  const [attachment,setAttachment]=useState<CommunityMedia>();
  const [episodeInput,setEpisodeInput]=useState({season:"",episode:""});
  const [scene,setScene]=useState(false);
  const [sceneTime,setSceneTime]=useState("");
  const [composerOpen,setComposerOpen]=useState(false);
  const [editingBio,setEditingBio]=useState(false);
  const profileEditor=useRef<HTMLDialogElement>(null);
  const [bioDraft,setBioDraft]=useState("");
  const [bio,setBio]=useState("");
  const canUse=!socialDisabled&&Boolean(profile.cloud&&profile.loginName);

  useEffect(()=>{
    if(!composerOpen)return;
    const close=(event:KeyboardEvent)=>{if(event.key==="Escape")setComposerOpen(false);};
    window.addEventListener("keydown",close);
    return()=>window.removeEventListener("keydown",close);
  },[composerOpen]);

  useEffect(()=>{
    if(!canUse)return;
    let current=true;
    void communityRequest(profile.id,"status").then(data=>{
      if(current){setVisible(Boolean(data.visible));setListPublic(Boolean(data.listPublic));setBio(data.bio||"");setBioDraft(data.bio||"");}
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
    if(!cursor)setHasMore(false);
    if(!viewId)setPerson(undefined);
    const timer=window.setTimeout(()=>{
      void communityRequest(profile.id,operation,values).then(data=>{
        if(!current)return;
        if(peopleMode)setPeople(data.people??[]);
        if(data.person){setPerson(data.person);if(data.person.id===profile.id)setBioDraft(data.person.bio||"");}
        if(data.posts){
          const incoming=data.posts;
          setPosts(previous=>cursor?[...previous,...incoming.filter(post=>!previous.some(item=>item.id===post.id))]:incoming);
          setHasMore(incoming.length===24);
          if(!cursor)setBotReplies(data.lumineReplies??[]);
        }
      }).catch(err=>{if(current)setError(err.message);}).finally(()=>{if(current)setLoading(false);});
    },peopleMode&&query?200:0);
    return()=>{current=false;window.clearTimeout(timer);};
  },[canUse,profile.id,tab,viewId,query,scope,replyPost?.id,cursor,revision,visible]);

  function navigate(next:Tab,target?:string){
    setTab(next);setViewId(target??(next==="mine"?profile.id:undefined));
    setProfileSection("posts");setScope(undefined);setQuery("");setReplyPost(undefined);setReplyBody("");
    setPerson(undefined);setPeople([]);setError("");setPosts([]);setCursor(undefined);setComposerOpen(false);setEditingBio(false);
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
  function updatePreferences(values:{visible?:boolean;listPublic?:boolean;bio?:string}){
    run(async()=>{
      const data=await communityRequest(profile.id,"preferences",values);
      setVisible(Boolean(data.visible));setListPublic(Boolean(data.listPublic));
      if(typeof values.bio==="string"){setBio(data.bio??values.bio.slice(0,160));setEditingBio(false);}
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
      const result=await communityRequest(profile.id,"publish",reply?{text:replyBody,postId:replyPost!.id}:{
        text:body,media:attachment?{...attachment,season,episode,seconds:scene?seconds:undefined}:undefined,
      });
      if(reply)setReplyBody("");
      else {setBody("");setAttachment(undefined);setShowAttach(false);setScene(false);setSceneTime("");setComposerOpen(false);}
      if(!/(^|[^\p{L}\p{N}_@])@lumine(?![\p{L}\p{N}_])/iu.test(reply?replyBody:body))return;
      if(!result.lumineTicket){setLumineStatus("Lumine aún no está disponible en Comunidad.");return;}
      setLumineStatus("Lumine está preparando su respuesta.");
      void replyAsLumine(result.lumineTicket).then(()=>{
        setLumineStatus("Lumine respondió en el hilo.");
        setCursor(undefined);
        refresh(value=>value+1);
      }).catch(()=>setLumineStatus("La publicación se guardó. Lumine no pudo responder ahora."));

    });
  }
  function attach(media:CommunityMedia,seconds?:number){
    setEpisodeInput({season:"",episode:""});
    setAttachment(media);setShowAttach(false);setTitleQuery("");setScene(false);
    setSceneTime(seconds===undefined?"":timeLabel(Math.min(99999,Math.floor(seconds))));
  }
  function showThread(post:CommunityPost){
    threadReturn.current={posts,botReplies,more:hasMore,scroll:window.scrollY};
    window.scrollTo({top:0,behavior:"instant"});setReplyPost(post);setReplyBody("");setCursor(undefined);setHasMore(false);setError("");setPosts([]);
  }
  function updatePost(post:CommunityPost,operation:"like"|"unlike"|"remove"){
    if(operation==="remove"){
      run(async()=>{await communityRequest(profile.id,operation,{postId:post.id});if(replyPost?.id===post.id)setReplyPost(undefined);});return;
    }
    if(pendingLikes.current.has(post.id))return;
    pendingLikes.current.add(post.id);
    const changed={...post,liked:operation==="like",likes:Math.max(0,post.likes+(operation==="like"?1:-1))};
    const replace=(value:CommunityPost)=>{
      setPosts(rows=>rows.map(row=>row.id===post.id?value:row));
      setBotReplies(rows=>rows.map(row=>row.id===post.id?value:row));
      setReplyPost(current=>current?.id===post.id?value:current);
    };
    replace(changed);
    void communityRequest(profile.id,operation,{postId:post.id}).catch(error=>{replace(post);setError(error.message);}).finally(()=>pendingLikes.current.delete(post.id));
  }

  function renderPost(post:CommunityPost, isReply=false){
    return <article key={post.id} className={"community-post"+(isReply?" community-response":"")}>
      <header>
        {post.author.bot?<div className="community-identity community-lumine">
          <Sparkles size={19}/><span><strong>Lumine</strong><small>@lumine</small></span>
        </div>:<button type="button" className="community-identity" onClick={()=>navigate(post.author.id===profile.id?"mine":"people",post.author.id)}>
          <ProfileAvatar profile={post.author}/><span><strong>{post.author.name}</strong><small>@{post.author.loginName}</small></span>
        </button>}
        <time dateTime={post.createdAt}>{formatDate.format(new Date(post.createdAt))}</time>
        {post.author.id===profile.id&&visible&&<button className="community-icon" type="button" aria-label="Eliminar publicación"
          disabled={busy} onClick={()=>updatePost(post,"remove")}><Trash2 size={16}/></button>}
      </header>
      <p>{post.text}</p>
      {post.media&&<MediaCard media={post.media} onOpen={onOpen} feature/>}
      {<footer>
        <button type="button" className="community-icon" aria-label={`${post.liked?"Quitar Me gusta":"Me gusta"} · ${post.likes}`} aria-pressed={post.liked}
          disabled={busy||!visible} onClick={()=>updatePost(post,post.liked?"unlike":"like")}><Heart size={20} fill={post.liked?"currentColor":"none"}/><span className="community-action-count" aria-hidden="true">{post.likes||""}</span></button>
        {!replyPost&&<button type="button" className="community-icon" aria-label={post.replies+" respuestas"}
          onClick={()=>showThread(post)}><MessageCircle size={20}/><span className="community-action-count" aria-hidden="true">{post.replies||""}</span></button>}
      </footer>}
    </article>;
  }

  const viewingPeople=Boolean(scope)||(tab==="people"&&!viewId);
  const writing=visible&&composerOpen&&(tab==="activity"||tab==="following")&&!viewId&&!replyPost;
  const ownCard=viewId===profile.id;
  const savedTitles=uniqueLibraryTitles(watchlist,media=>media);
  const recentTitles=latestByTitle(progress.filter(record=>record.media.type==="movie"||!!episodePosition(record)));
  const savedChoices=savedTitles.slice(0,24);
  const recentChoices=recentTitles.slice(0,15);
  const savedCard=(media:Media):CommunityMedia=>{
    const record=latestPositionFor(media,recentTitles);
    return {...communityMedia(media),...(record?{id:record.media.id,imdb:record.media.imdb??media.imdb,metadataSource:record.media.metadataSource,...episodePosition(record)}:undefined)};
  };

  const account=person??(ownCard?{
    ...profile,followers:0,following:0,bio,watchlist:savedTitles.map(savedCard),isFollowing:false,
  }:undefined);
  const shownList=ownCard?savedTitles.map(savedCard):account?.watchlist?uniqueLibraryTitles(account.watchlist,media=>media):undefined;

  return <main className={`community-page${personal?" luma-profile-page":""}${replyPost?" community-thread-page":""}`}>
    {personal&&ownCard&&!scope&&!replyPost&&<ProfileShowcase active={profile} profiles={[profile]} bannerOnly/>}
    {personal&&ownCard&&!canUse&&<section className="community-profile luma-personal-profile">
      <div className="community-profile-top"><ProfileAvatar profile={profile}/><div><h1>{profile.name}</h1>{profile.loginName&&<p>@{profile.loginName}</p>}</div></div>
      <details className="luma-profile-settings"><summary aria-label="Ajustes del perfil"><Settings size={20}/></summary><div className="luma-profile-settings-menu" onClick={event=>{if((event.target as Element).closest("button"))event.currentTarget.closest("details")?.removeAttribute("open");}}>{profileActions}</div></details>
      <details className="community-list"><summary><Bookmark size={17}/> Mi lista <small>{savedTitles.length}</small></summary>
        {savedTitles.length?<div>{savedTitles.map(media=><MediaCard key={media.type+media.id} media={savedCard(media)} onOpen={onOpen}/>)}</div>:<p>Todavía no hay títulos en tu lista.</p>}</details>
    </section>}
    {!personal&&!replyPost&&<header className="community-heading">
      <div className="community-heading-title"><h1>Comunidad</h1><p>Lo que ves, compartido con tu gente.</p></div>
      {canUse&&<div className="community-heading-actions">
        <button type="button" className="community-icon" aria-label="Buscar personas" onClick={()=>navigate("people")}><Search size={19}/></button>
        {visible&&<button type="button" className="community-compose-trigger" aria-label="Crear publicación" onClick={()=>{
          setTab("activity");setViewId(undefined);setScope(undefined);setReplyPost(undefined);setError("");setComposerOpen(true);
        }}><Plus size={20}/></button>}
        <button type="button" className="community-own-avatar" aria-label="Mi perfil" onClick={()=>navigate("mine")}><ProfileAvatar profile={profile}/></button>
      </div>}
    </header>}
    {!canUse?(!personal&&<section className="community-empty"><UsersRound size={26}/><h2>Entra con tu perfil de Luma</h2><p>Necesitas un usuario y un PIN para participar en Comunidad.</p>
      <button type="button" className="community-button" onClick={onProfiles}>Abrir perfiles</button></section>):<>
      {!viewId&&!scope&&!replyPost&&tab!=="people"&&<nav className="community-tabs" aria-label="Publicaciones">
        {tabs.map(item=><button type="button" key={item.value} aria-current={tab===item.value?"page":undefined}
          onClick={()=>navigate(item.value)}>{item.label}</button>)}
      </nav>}
      {lumineStatus&&<p className="community-muted" role="status">{lumineStatus}</p>}
      {error&&<div className="community-error" role="alert">{error}<button type="button" className="community-icon" aria-label="Cerrar aviso" onClick={()=>setError("")}><X size={16}/></button></div>}
      {!personal&&visible===false&&<section className="community-invite">
        <div><strong>Únete a Comunidad</strong><p>Tu nombre, usuario, avatar y publicaciones serán visibles para perfiles de Luma. Tú eliges si compartes Mi lista.</p></div>
        <button type="button" className="community-button" disabled={busy} onClick={()=>updatePreferences({visible:true})}>Activar mi perfil</button>
      </section>}
      {(replyPost||scope||(viewId&&!ownCard))&&<button type="button" className="community-button secondary community-back" onClick={()=>{
        if(scope){setScope(undefined);setQuery("");return;}
        if(replyPost){const previous=threadReturn.current;setPosts(previous?.posts.map(post=>post.id===replyPost.id?replyPost:post)??[]);setBotReplies(previous?.botReplies??[]);setHasMore(previous?.more??false);setReplyPost(undefined);setCursor(undefined);requestAnimationFrame(()=>window.scrollTo({top:previous?.scroll??0,behavior:"instant"}));return;}
        navigate(personal?"mine":"people");
      }}><ArrowLeft size={18}/><span>Volver</span></button>}
      {viewId&&account&&!scope&&!replyPost&&<section className={`community-profile${personal&&ownCard?" luma-personal-profile":""}`}>
        <div className="community-profile-top">
          <ProfileAvatar profile={account}/><div><h1>{account.name}</h1>{account.loginName&&<p>@{account.loginName}</p>}</div>
          {!ownCard&&visible&&<button type="button" className={"community-button"+(account.isFollowing?" secondary":"")} disabled={busy}
            onClick={()=>run(()=>communityRequest(profile.id,account.isFollowing?"unfollow":"follow",{target:account.id}))}>{account.isFollowing?"Dejar de seguir":"Seguir"}</button>}
        </div>
        <div className="community-counts">
          <button type="button" className="community-icon" disabled={ownCard&&!visible} onClick={()=>setScope("followers")}><b>{account.followers}</b> Seguidores</button>
          <button type="button" className="community-icon" disabled={ownCard&&!visible} onClick={()=>setScope("following")}><b>{account.following}</b> Siguiendo</button>
        </div>
        {account.bio&&<div className="community-profile-description">{account.bio}</div>}
        {ownCard&&<details className="luma-profile-settings"><summary aria-label="Ajustes del perfil" title="Ajustes"><Settings size={20}/></summary><div className="luma-profile-settings-menu" onClick={event=>{if((event.target as Element).closest("button"))event.currentTarget.closest("details")?.removeAttribute("open");}}>{profileActions}<button type="button" className="community-quiet-action" aria-label="Editar perfil y privacidad" title="Editar perfil y privacidad" onClick={()=>profileEditor.current?.showModal()}><span className="profile-menu-label">Editar perfil y privacidad</span><Pencil size={20} aria-hidden="true"/></button></div></details>}
        <nav className="community-profile-sections" aria-label="Secciones del perfil">{([['posts','Publicaciones'],['list','Mi lista'],...(ownCard?[['activity','Actividad']]:[])] as const).map(([id,label])=><button key={id} type="button" aria-current={profileSection===id?"page":undefined} onClick={()=>setProfileSection(id as typeof profileSection)}>{label}</button>)}</nav>
        {profileSection==="activity"&&ownCard&&<div className="community-profile-grid">{recentChoices.map(record=><MediaCard key={record.key} media={{...communityMedia(record.media),...episodePosition(record)}} onOpen={onOpen}/>)}</div>}
        {ownCard&&<dialog className="luma-profile-editor" ref={profileEditor} aria-labelledby="luma-profile-editor-title"
          onClose={()=>setEditingBio(false)}>
          <header><h2 id="luma-profile-editor-title">Perfil y privacidad</h2>
            <button type="button" className="community-icon" aria-label="Cerrar" onClick={()=>profileEditor.current?.close()}><X size={21}/></button>
          </header><div className="community-profile-edit">
          {!editingBio?<button type="button" className="community-quiet-action" onClick={()=>{setBioDraft(bio);setEditingBio(true);}}>Editar descripción</button>:
            <form onSubmit={event=>{event.preventDefault();updatePreferences({bio:bioDraft});}}>
              <textarea aria-label="Descripción del perfil" placeholder="Cuéntales algo de ti" value={bioDraft} maxLength={160}
                onChange={event=>setBioDraft(event.target.value)} rows={3}/>
              <div><small>{bioDraft.length}/160</small><button className="community-quiet-action" type="button" onClick={()=>setEditingBio(false)}>Cancelar</button>
                <button className="community-button" disabled={busy} type="submit">Guardar</button></div>
            </form>}
        </div>
        <div className="community-privacy">
          <label><span><strong>Hacer pública Mi lista</strong><small>Comparte hasta 60 títulos. Tu historial sigue siendo privado.</small></span>
            <input type="checkbox" role="switch" checked={listPublic} disabled={busy} onChange={event=>updatePreferences({listPublic:event.target.checked})}/></label>
          <label><span><strong>Perfil visible en Comunidad</strong><small>También controla la visibilidad de tus publicaciones.</small></span>
            <input type="checkbox" role="switch" checked={Boolean(visible)} disabled={busy} onChange={event=>updatePreferences({visible:event.target.checked})}/></label>
        </div></dialog>}
        {profileSection==="list"&&<div className="community-profile-grid">{shownList?.length?shownList.map(media=><MediaCard key={media.type+media.id} media={media} onOpen={onOpen}/>):<p className="community-muted">{shownList?"La lista está vacía.":"Esta lista es privada."}</p>}</div>}
      </section>}
      {viewingPeople&&<section className="community-people">
        <div className="community-search-heading"><div><h2>{scope?(scope==="followers"?"Seguidores":"Siguiendo"):"Buscar personas"}</h2>
          {!scope&&<p>Encuentra perfiles por nombre o @usuario.</p>}</div>
          {!scope&&<button type="button" className="community-icon" aria-label="Cerrar búsqueda" onClick={()=>navigate("activity")}><X size={18}/></button>}
        </div>
        <label className="community-search"><Search size={18}/><input autoFocus type="search" aria-label="Buscar por nombre o usuario"
          placeholder="Buscar por nombre o @usuario" value={query} maxLength={32} onChange={event=>setQuery(event.target.value)}/></label>
        {people.map(item=><button type="button" key={item.id} className="community-identity community-person-result" onClick={()=>navigate(item.id===profile.id?"mine":"people",item.id)}>
          <ProfileAvatar profile={item}/><span><strong>{item.name}</strong><small>@{item.loginName}</small>{item.bio&&<small className="community-user-bio">{item.bio}</small>}</span><ArrowLeft className="community-person-open" size={16}/></button>)}
        {!loading&&!people.length&&!error&&<p className="community-muted">No encontramos perfiles. Prueba con @usuario.</p>}
      </section>}
      {writing&&<div className="community-compose-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setComposerOpen(false);}}>
        <form className="community-composer" role="dialog" aria-modal="true" aria-labelledby="community-compose-title" onSubmit={event=>publish(event)}>
        <header className="community-composer-heading"><strong id="community-compose-title">Nueva publicación</strong>
          <button type="button" className="community-icon" aria-label="Cerrar" onClick={()=>setComposerOpen(false)}><X size={18}/></button></header>
        <div className="community-compose-input"><ProfileAvatar profile={profile}/><textarea autoFocus aria-label="Escribe tu publicación" placeholder="¿Qué te pareció lo que viste?" value={body}
          onChange={event=>setBody(event.target.value)} maxLength={600} rows={2}/></div>
        <button type="button" className="community-quiet-action" onClick={()=>setBody(value=>/\B@lumine\b/i.test(value)?value:("@lumine "+value).slice(0,600))}><Sparkles size={15}/> Mencionar a Lumine</button>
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
          <label className="community-search"><Search size={17}/><input autoFocus type="search" value={titleQuery} placeholder="Buscar películas o series" aria-label="Buscar título para publicar" onChange={event=>setTitleQuery(event.target.value)}/></label>
          {titleQuery.trim().length>=2?<>{titleLoading&&<p role="status">Buscando…</p>}{titleResults.map(media=><AttachmentResult key={media.type+media.id} media={communityMedia(media)} onChoose={()=>attach(communityMedia(media))}/>)}{!titleLoading&&!titleResults.length&&<p>Sin resultados.</p>}</>:<>
          {!!recentChoices.length&&<><h3>Vistos recientemente</h3>{recentChoices.map(record=>{
            const media={...communityMedia(record.media),...episodePosition(record)};
            return <AttachmentResult key={record.key} media={media} onChoose={()=>attach(media,record.seconds)}/>;
          })}</>}
          {!!savedChoices.length&&<><h3>Mi lista</h3>{savedChoices.map(media=><AttachmentResult key={media.type+media.id} media={communityMedia(media)} onChoose={()=>attach(communityMedia(media))}/>)}</>}
          {!recentChoices.length&&!savedChoices.length&&<p>Busca cualquier título del catálogo.</p>}</>}
        </div>}
        <footer><button type="button" className="community-quiet-action" aria-expanded={showAttach} onClick={()=>setShowAttach(!showAttach)}><Film size={17}/> Adjuntar título</button>
          <span>{body.length}/600</span><button type="submit" className="community-button" disabled={busy||!body.trim()}><Send size={16}/> Publicar</button></footer>
        </form>
      </div>}
      {replyPost&&<section className="community-thread">{renderPost(replyPost)}
        {visible&&<form className="community-reply" onSubmit={event=>publish(event,true)}><ProfileAvatar profile={profile}/><div className="community-reply-field"><textarea rows={1} aria-label="Escribe una respuesta" placeholder="Añade una respuesta"
          value={replyBody} maxLength={600} onChange={event=>setReplyBody(event.target.value)}/>
          <button className="community-button" aria-label="Enviar respuesta" disabled={busy||!replyBody.trim()}><Send size={18}/></button></div></form>}
      </section>}
      {!viewingPeople&&(!viewId||replyPost||profileSection==="posts")&&<section className="community-feed" aria-label={replyPost?"Respuestas":"Publicaciones"}>

        {(replyPost?[...posts,...botReplies].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)):posts).map(post=>renderPost(post,Boolean(replyPost)))}
        {!loading&&!posts.length&&!botReplies.length&&!error&&(!viewId||person)&&<div className="community-empty"><MessageCircle size={25}/>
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
