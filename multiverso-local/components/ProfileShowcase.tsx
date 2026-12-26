"use client";

import {useEffect,useRef,useState} from "react";
import {ArrowLeft,ImagePlus,Play,Trash2,X} from "lucide-react";
import {familyRequest} from "@/lib/luma/family-client";
import {imageData} from "@/lib/luma/profile-avatars";
import type {Profile,ProfileBanner,ProfileCard,ProfileContact} from "@/lib/types";
import {ProfileAvatar} from "./ProfileAvatar";

function fileData(file:File){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}
function safeMedia(value:string|undefined,type:"image"|"video"){
  const allowed=type==="image"?/^data:image\/(webp|png|jpeg|gif);base64,[a-z0-9+/]+=*$/i:
    /^data:video\/(mp4|quicktime|webm);base64,[a-z0-9+/]+=*$/i;
  return value&&value.length<1_460_000&&allowed.test(value)?value:undefined;
}

export default function ProfileShowcase({active,profiles,onBack,bannerOnly=false}:{active:Profile;profiles:Profile[];onBack?:()=>void;bannerOnly?:boolean}){
  const [target,setTarget]=useState(active.id);
  const [card,setCard]=useState<ProfileCard>();
  const [contacts,setContacts]=useState<ProfileContact[]>([]);
  const [busy,setBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState("");
  const [editingBanner,setEditingBanner]=useState(false);
  const bannerDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(editingBanner&&!bannerDialog.current?.open)bannerDialog.current?.showModal();},[editingBanner,bannerOnly]);
  const [poster,setPoster]=useState("");
  const [motion,setMotion]=useState("");
  const [playing,setPlaying]=useState(false);
  const [composing,setComposing]=useState(false);
  const [title,setTitle]=useState("");
  const [review,setReview]=useState("");
  const canShare=!!(active.cloud&&active.loginName);
  const current=profiles.find(item=>item.id===target)||contacts.find(item=>item.id===target);
  const owner=active.id===target;
  const shown=card?.id===target?card:undefined;
  const person=shown||current||active;
  const people=[...new Map([...contacts,...profiles.filter(item=>item.cloud&&item.loginName&&item.id!==active.id)]
    .map(person=>[person.id,person])).values()];

  useEffect(()=>{
    if(!canShare)return;
    let stale=false;
    setBusy(true);setMessage("");setPlaying(false);
    void familyRequest("profile-card-get",{profileId:active.id,target}).then(result=>{
      if(!stale){setCard(result.card);if(result.card?.contacts)setContacts(result.card.contacts);}
    }).catch(error=>{
      if(!stale)setMessage((error as Error).message);
    }).finally(()=>{if(!stale)setBusy(false);});
    return ()=>{stale=true;};
  },[active.id,canShare,target]);

  async function update(action:string,values:object,after?:()=>void){
    if(!owner||!shown||saving)return;
    setSaving(true);setMessage("");
    try{
      await familyRequest(action,{profileId:active.id,...values});
      after?.();
      const next=await familyRequest("profile-card-get",{profileId:active.id,target});
      setCard(next.card);
    }catch(error){setMessage((error as Error).message);}
    finally{setSaving(false);}
  }

  async function attachImage(file:File){
    setSaving(true);setMessage("");
    try{
      const value=file.type==="image/gif"?(file.size<=525_000?await fileData(file):undefined):await imageData(file,1440,540);
      if(!value||value.length>720_000)throw Error("Elige un GIF de hasta 525 KB o una foto fija.");
      setPoster(value);
      if(file.type==="image/gif")setMotion("");
    }catch(error){setMessage((error as Error).message);}
    finally{setSaving(false);}
  }
  async function attachMotion(file:File){
    setSaving(true);setMessage("");
    try{
      if(!/^video\/(mp4|quicktime|webm)$/.test(file.type)||file.size>1_080_000)
        throw Error("Elige un video corto en MP4, MOV o WebM de hasta 1 MB.");
      setMotion(await fileData(file));
    }catch(error){setMessage((error as Error).message);}
    finally{setSaving(false);}
  }

  function choose(id:string){
    setTarget(id);setComposing(false);setEditingBanner(false);setTitle("");setReview("");
  }
  const image=safeMedia(shown?.banner?.image,"image");
  const video=safeMedia(shown?.banner?.motion,"video");

  return <section className={`profile-showcase${bannerOnly?" profile-hero-banner":""}`} aria-label={bannerOnly?"Banner de perfil":"Perfil de Luma"}>
    {!bannerOnly&&<header><button type="button" data-tv-back onClick={onBack} aria-label="Volver a perfiles"><ArrowLeft size={19}/></button>
      {people.length>0&&<label>Ver perfil<select value={target} disabled={saving} onChange={event=>choose(event.currentTarget.value)}>
        <option value={active.id}>Mi perfil</option>{people.map(item=><option key={item.id} value={item.id}>{item.name} · @{item.loginName}</option>)}
      </select></label>}
    </header>}
    <div className="profile-showcase-banner" data-animated={image?.startsWith("data:image/gif;")}>
      {image&&<img src={image} alt="" decoding="async"/>}
      {video&&playing&&<video src={video} poster={image} autoPlay muted loop playsInline onError={()=>{setPlaying(false);setMessage("No se pudo abrir el video del banner en este dispositivo.");}}/>}
      {video&&<button type="button" aria-label={playing?"Detener banner":"Animar banner"} onClick={()=>setPlaying(current=>!current)}><Play size={16}/>{playing?"Detener":"Animar"}</button>}
      {bannerOnly&&shown&&owner&&<button type="button" className="profile-banner-action" aria-label="Cambiar banner" title="Cambiar banner"
        aria-expanded={editingBanner} onClick={()=>{setPoster(shown.banner?.image||"");setMotion(shown.banner?.motion||"");setEditingBanner(current=>!current);}}><ImagePlus size={18}/></button>}
    </div>
    {!bannerOnly&&<div className="profile-showcase-identity">
      <ProfileAvatar profile={person}/><div><h2>{person.name}</h2>{person.loginName&&<p>@{person.loginName}</p>}</div>
      {shown&&owner&&<button type="button" onClick={()=>{setPoster(shown.banner?.image||"");setMotion(shown.banner?.motion||"");setEditingBanner(current=>!current);}}><ImagePlus size={16}/> Cambiar banner</button>}
    </div>}
    {message&&<p role="alert" className="profile-auth-error">{message}</p>}
    {!bannerOnly&&busy&&<p role="status">Cargando perfil…</p>}
    {!bannerOnly&&!canShare&&<p>Sincroniza tu perfil para compartir opiniones con tu grupo.</p>}
    {owner&&editingBanner&&shown&&<dialog ref={bannerDialog} className="luma-banner-editor" onCancel={()=>setEditingBanner(false)} aria-labelledby="luma-banner-editor-title">
    <header><h2 id="luma-banner-editor-title">Personaliza tu banner</h2><button type="button" aria-label="Cerrar" onClick={()=>setEditingBanner(false)}><X size={20}/></button></header>
    <form className="profile-showcase-form" onSubmit={event=>{
      event.preventDefault();const banner:ProfileBanner|null=poster?{image:poster,...(motion?{motion}:{})}:null;
      void update("profile-card-banner",{banner},()=>setEditingBanner(false));
    }}>
      <label>Foto o GIF<input type="file" accept="image/*" disabled={saving} onChange={event=>{
        const file=event.currentTarget.files?.[0];if(file)void attachImage(file);
      }}/></label>
      <label>Video de la Live Photo<input type="file" accept="video/mp4,video/quicktime,video/webm,.mov" disabled={saving||!poster} onChange={event=>{
        const file=event.currentTarget.files?.[0];if(file)void attachMotion(file);
      }}/></label>
      <p>Para una Live Photo, elige la imagen y el video exportados.</p>
      {safeMedia(poster,"image")&&<img className="profile-banner-preview" src={poster} alt="Vista previa del banner"/>}
      <div><button type="submit" disabled={saving}>Guardar banner</button>
        {motion&&<button type="button" disabled={saving} onClick={()=>setMotion("")}>Quitar video</button>}
        {shown.banner&&<button type="button" disabled={saving} onClick={()=>void update("profile-card-banner",{banner:null},()=>setEditingBanner(false))}>Quitar banner</button>}
      </div>
    </form></dialog>}
    {!bannerOnly&&shown&&<section className="profile-opinions">
      <header><h3>Opiniones</h3>{owner&&<button type="button" onClick={()=>setComposing(current=>!current)}>Escribir opinión</button>}</header>
      {composing&&owner&&<form className="profile-showcase-form" onSubmit={event=>{
        event.preventDefault();void update("profile-review-add",{title:title.trim(),text:review.trim()},()=>{
          setTitle("");setReview("");setComposing(false);
        });
      }}>
        <label>Película o serie<input required maxLength={100} value={title} onChange={event=>setTitle(event.currentTarget.value)}/></label>
        <label>Tu opinión<textarea required maxLength={600} rows={3} value={review} onChange={event=>setReview(event.currentTarget.value)}/></label>
        <p>La podrán leer las personas con acceso a tu perfil.</p>
        <button type="submit" disabled={saving||!title.trim()||!review.trim()}>Publicar opinión</button>
      </form>}
      {!shown.reviews.length&&<p>Todavía no hay opiniones.</p>}
      {shown.reviews.map(entry=><article key={entry.id}>
        <header><h4>{entry.title}</h4><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString("es-MX",{dateStyle:"medium"})}</time>
          {owner&&<button type="button" aria-label={`Eliminar opinión sobre ${entry.title}`} disabled={saving} onClick={()=>{
            if(confirm("¿Eliminar esta opinión?"))void update("profile-review-remove",{reviewId:entry.id});
          }}><Trash2 size={16}/></button>}</header><p>{entry.text}</p>
      </article>)}
    </section>}
  </section>;
}
