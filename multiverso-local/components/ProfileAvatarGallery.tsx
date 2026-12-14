"use client";

import {useEffect,useRef,useState} from "react";
import {ArrowLeft,Check,ImagePlus,Search} from "lucide-react";
import {avatarStyles,characterAvatars,imageData,presetAvatars,type AvatarOption} from "@/lib/luma/profile-avatars";

export default function ProfileAvatarGallery({selected,onPick,onBack}:{selected?:string;onPick:(avatar:string,key?:string)=>void;onBack:()=>void}){
  const [tab,setTab]=useState<"luma"|"anime"|"series">("luma");
  const [style,setStyle]=useState<typeof avatarStyles[number][0]>("lorelei");
  const [title,setTitle]=useState("");
  const [results,setResults]=useState<AvatarOption[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [active,setActive]=useState(selected);
  const request=useRef<AbortController|null>(null);
  const assetRequest=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();assetRequest.current?.abort();},[]);
  const options=tab==="luma"?presetAvatars(style):results;
  const suggested=tab==="anime"?["One Piece","Pokémon","My Hero Academia","Digimon"]:["El mentalista","Doctor Who","Stranger Things","Merlin"];

  async function search(value:string){
    if(tab==="luma"||!value.trim())return;
    request.current?.abort();
    const run=new AbortController();request.current=run;
    setTitle(value);setMessage("");setBusy(true);
    try{
      const items=await characterAvatars(tab,value.trim(),run.signal);
      if(run.signal.aborted)return;
      setResults(items);
      if(!items.length)setMessage("No hay retratos para este título.");
    }catch{
      if(!run.signal.aborted)setMessage("El catálogo no respondió. Intenta con otro título o vuelve en un momento.");
    }finally{if(!run.signal.aborted)setBusy(false);}
  }
  async function choose(item:AvatarOption){
    assetRequest.current?.abort();
    const run=new AbortController();assetRequest.current=run;
    setActive(item.key);setBusy(true);setMessage("");
    try{
      const response=await fetch(new URL(item.image,document.baseURI),{credentials:"omit",referrerPolicy:"no-referrer",
        signal:AbortSignal.any([run.signal,AbortSignal.timeout(6500)])});
      if(!response.ok)throw Error("No se pudo cargar la imagen.");
      const avatar=await imageData(await response.blob(),192,192);
      if(!run.signal.aborted)onPick(avatar,item.key);
    }catch{
      if(!run.signal.aborted){
        setMessage("No se pudo guardar este retrato. Puedes elegir otro o subir tu propia foto.");
        setActive(selected);
      }
    }finally{if(!run.signal.aborted)setBusy(false);}
  }
  return <section className="profile-editor profile-auth profile-gallery" aria-label="Elegir avatar">
    <header className="profile-auth-bar"><button type="button" data-tv-back onClick={onBack} aria-label="Volver al perfil"><ArrowLeft size={19}/></button><b>luma.</b></header>
    <h2>Elige tu avatar</h2>
    <div className="profile-avatar-tabs" aria-label="Catálogos de avatares">
      {([["luma","Ilustraciones"],["anime","Anime"],["series","Series"]] as const).map(([key,label])=>
        <button type="button" aria-pressed={tab===key} key={key} onClick={()=>{
          request.current?.abort();assetRequest.current?.abort();setBusy(false);setTab(key);setResults([]);setTitle("");setMessage("");
        }}>{label}</button>)}
    </div>
    {tab==="luma"?<div className="profile-avatar-collections" aria-label="Estilos de ilustración">
      {avatarStyles.map(([key,label])=><button type="button" key={key} aria-pressed={style===key} onClick={()=>setStyle(key)}>{label}</button>)}
    </div>:<>
      <div className="profile-gallery-search"><Search size={17}/><input type="search" maxLength={80} aria-label={tab==="anime"?"Buscar anime":"Buscar una serie"} placeholder={tab==="anime"?"Buscar anime":"Buscar una serie"}
        value={title} onChange={event=>setTitle(event.currentTarget.value)} onKeyDown={event=>{
          if(event.key==="Enter"){event.preventDefault();void search(title);}
        }}/><button type="button" disabled={!title.trim()||busy} onClick={()=>void search(title)}>Buscar</button></div>
      <div className="profile-avatar-collections" aria-label="Títulos sugeridos">
        {suggested.map(value=><button type="button" key={value} onClick={()=>void search(value)}>{value}</button>)}
      </div>
    </>}
    {busy&&<p role="status" className="profile-auth-status">Cargando…</p>}
    {message&&<p role="status" className="profile-auth-status">{message}</p>}
    <div className="profile-avatar-grid">
      {options.map(item=><button type="button" key={item.key} aria-pressed={active===item.key} disabled={busy} aria-label={item.name} title={item.name}
        onClick={()=>void choose(item)}>
        <img src={item.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"/>
        {active===item.key&&<span><Check size={15}/></span>}
      </button>)}
    </div>
    <label className="profile-gallery-upload"><ImagePlus size={18}/> Subir mi imagen<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic"
      disabled={busy} onChange={async event=>{
        const file=event.currentTarget.files?.[0];if(!file)return;
        setBusy(true);setMessage("");
        try{onPick(await imageData(file,192,192));}catch(error){setMessage((error as Error).message);}
        finally{setBusy(false);}
      }}/></label>
    <p className="profile-gallery-credit">{tab==="luma"?<a href="https://www.dicebear.com/licenses/" target="_blank" rel="noreferrer">Ilustraciones de DiceBear</a>:
      tab==="series"?<><a href={results[0]?.link||"https://www.tvmaze.com/api"} target="_blank" rel="noreferrer">TVmaze</a> · CC BY-SA</>:
      <a href={results[0]?.link||"https://anilist.co/"} target="_blank" rel="noreferrer">{results[0]?.credit||"AniList y Jikan"}</a>}</p>
  </section>;
}
