"use client";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ArrowLeft,Check,ChevronRight,Cloud,LockKeyhole,Pencil,Plus,Trash2,UsersRound,LogIn,UserRound} from "lucide-react";
import type {Profile} from "@/lib/types";
import FamilyPanel from "./FamilyPanel";
import {familyRequest} from "@/lib/luma/family-client";
import {rememberedPin,usesNativeProfileVault} from "@/lib/luma/device-vault";
import ProfileAvatarGallery from "./ProfileAvatarGallery";
import ProfileShowcase from "./ProfileShowcase";

import {ProfileAvatar} from "./ProfileAvatar";
export {ProfileAvatar} from "./ProfileAvatar";

const handleDismissal=(id:string)=>"luma:local-handle-offer:"+id;
function declineHandle(id:string){
 try{localStorage.setItem(handleDismissal(id),"1");}catch{}
}
function shouldOfferHandle(profile:Profile){
 if(profile.loginName)return false;
 if(profile.cloud)return true;
 if(profile.id==="default"&&profile.name==="Mi perfil")return false;
 try{return !localStorage.getItem(handleDismissal(profile.id));}catch{return false;}
}

export default function ProfilePicker({profiles:availableProfiles,active,onSelect,onSave,onRemove,onChanged,initial=false,initialFamily=false}:{
 profiles:Profile[];active:string;onSelect:(id:string)=>void;onSave:(profile:Profile,credentials?:{handle:string;pin:string;remember:boolean})=>Promise<string|void>;
 onRemove:(id:string)=>Promise<void>;onChanged:()=>void;initial?:boolean;initialFamily?:boolean;
}){
 const [editing,setEditing]=useState<Profile|null>(null);
 const [confirm,setConfirm]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [family,setFamily]=useState(initialFamily);
 const [manage,setManage]=useState(false);
 const [showcase,setShowcase]=useState(false);
 const [gallery,setGallery]=useState(false);
 const [avatarKey,setAvatarKey]=useState<string|null>();
 const [syncNew,setSyncNew]=useState(true);
 const [unlock,setUnlock]=useState<{profile:Profile;edit:boolean}|null>(null);
 const [pin,setPin]=useState("");
 const [remembered,setRemembered]=useState<Set<string>>(()=>new Set());
 const [remember,setRemember]=useState(false);
 const [changingPin,setChangingPin]=useState(false);
 const [account,setAccount]=useState<{profile?:Profile;edit?:boolean}|null>(null);
 const [handle,setHandle]=useState("");
 const [pinCaret,setPinCaret]=useState(0);
 const pinInput=useRef<HTMLInputElement>(null);
 const unlockAvatar=useRef<HTMLDivElement>(null);
 const selectedTile=useRef<HTMLButtonElement>(null);
 const avatarOrigin=useRef<DOMRect|null>(null);
 const returning=useRef(false);
 const pinLength=Math.max(4,pin.length);
 const profiles=availableProfiles.map(profile=>remembered.has(profile.id)?{...profile,remembered:true}:profile);
 const isNew=!!editing&&!profiles.some(item=>item.id===editing.id);
 const formTitle=account?.profile?"Elige tu @usuario":account?"Iniciar sesión":isNew?"Crea tu perfil":"Editar perfil";
 const activeProfile=profiles.find(profile=>profile.id===active);

 useEffect(()=>{
   if(usesNativeProfileVault())return;
   let cancelled=false;
   void Promise.all(availableProfiles.filter(profile=>profile.cloud).map(async profile=>
     await rememberedPin(profile.id).catch(()=>undefined)?profile.id:undefined)).then(ids=>{
       if(!cancelled)setRemembered(new Set(ids.filter((id):id is string=>!!id)));
     });
   return ()=>{cancelled=true;};
 },[availableProfiles]);

 const rememberOption=<label className="profile-remember"><input type="checkbox" disabled={busy} checked={remember}
   onChange={event=>setRemember(event.currentTarget.checked)}/> Recordar PIN en este dispositivo</label>;

 function formBar(onBack:()=>void){
   return <header className="profile-auth-bar"><button type="button" data-tv-back aria-label="Volver a perfiles" disabled={busy} onClick={onBack}><ArrowLeft size={19}/></button><b>luma.</b></header>;
 }

 useLayoutEffect(()=>{
   const tile=selectedTile.current;
   const returnToTile=!unlock&&returning.current;
   const avatar=(unlock?unlockAvatar.current:tile)?.querySelector<HTMLElement>(".profile-avatar");
   const from=avatarOrigin.current;
   avatarOrigin.current=null;
   if(unlock)pinInput.current?.focus({preventScroll:true});
   if(returnToTile){
     returning.current=false;
     tile?.focus({preventScroll:true});
   }
   if(!avatar||!from||(!unlock&&!returnToTile)||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
   const to=avatar.getBoundingClientRect();
   if(!to.width||!from.width)return;
   const move=avatar.animate([
     {transform:`translate(${from.left+from.width/2-to.left-to.width/2}px, ${from.top+from.height/2-to.top-to.height/2}px) scale(${from.width/to.width})`},
     {transform:"none"},
   ],{duration:360,easing:"cubic-bezier(.22,.8,.28,1)"});
   return ()=>move.cancel();
 },[unlock]);
 function accountFields(){
   return <>
     <label className="profile-auth-field">Nombre de usuario
       <span className="profile-auth-handle"><span aria-hidden="true">@</span><input required minLength={3} maxLength={32} autoComplete="username"
       autoCapitalize="none" placeholder="usuario" value={handle} disabled={busy}
       onChange={event=>setHandle(event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g,""))}/></span>
     </label>
     <label className="profile-auth-field profile-auth-pin">PIN del perfil
       <span className="profile-pin-control" data-length="4">
         <input required type="password" autoComplete={account&&!account.profile?"current-password":"new-password"}
           inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={pin} disabled={busy} onChange={event=>setPin(event.target.value.replace(/\D/g,""))}/>
         <span className="profile-pin-slots" aria-hidden="true">
           {Array.from({length:4},(_,i)=><span key={i} className="profile-pin-slot" data-current={i===Math.min(pin.length,3)}>{pin[i]?"•":"–"}</span>)}
         </span>
       </span>
     </label>
   </>;
 }
 function afterUnlock(profile:Profile,edit=false){
   if(shouldOfferHandle(profile)){setAccount({profile,edit});setHandle("");return;}
   if(edit){setAvatarKey(undefined);setEditing(profile);}else onSelect(profile.id);
 }
 function closeForm(){
   if(busy)return;
   setEditing(null);setAccount(null);setGallery(false);setConfirm(false);
   setPin("");setChangingPin(false);setMessage("");
 }
 function keepLocal(profile:Profile,edit=false){
   declineHandle(profile.id);
   closeForm();
   if(edit){setAvatarKey(undefined);setEditing(profile);}else onSelect(profile.id);
 }

 function requestPin(profile:Profile,edit:boolean,tile:HTMLButtonElement){
   selectedTile.current=tile;
   avatarOrigin.current=tile.querySelector(".profile-avatar")?.getBoundingClientRect()??null;
   setPinCaret(0);
   setUnlock({profile,edit});
 }

 async function choose(profile:Profile,edit:boolean,tile:HTMLButtonElement){
   if(busy)return;
   setMessage("");setFamily(false);setPin("");setChangingPin(false);setRemember(false);
   if(!profile.needsPin){afterUnlock(profile,edit);return;}
   if(profile.remembered){
     setBusy(true);
     try{
       const result=await familyRequest("resume-profile",{profileId:profile.id});
       afterUnlock({...result.profiles?.find(item=>item.id===profile.id)??profile,remembered:true},edit);
       onChanged();
       return;
     }catch(error){
       setMessage((error as Error).message);
       if(!usesNativeProfileVault()&&!await rememberedPin(profile.id).catch(()=>undefined)){
         setRemembered(current=>new Set([...current].filter(id=>id!==profile.id)));
       }
     }
     finally{setBusy(false);}
   }
   requestPin(profile,edit,tile);
 }

 function cancelUnlock(){
   if(busy)return;
   avatarOrigin.current=unlockAvatar.current?.querySelector(".profile-avatar")?.getBoundingClientRect()??null;
   returning.current=true;
   setUnlock(null);setPin("");setMessage("");
 }

 async function unlockProfile(){
   if(!unlock||busy||pin.length<4)return;
   setBusy(true);setMessage("");
   try{
     const result=await familyRequest("unlock",{profileId:unlock.profile.id,pin,remember});
     const opened=result.profiles?.find(item=>item.id===unlock.profile.id)??unlock.profile;
     afterUnlock({...opened,remembered:remember&&!result.rememberError},unlock.edit);
     setUnlock(null);setPin("");onChanged();
   }catch(error){
     setMessage((error as Error).message);
     pinInput.current?.focus({preventScroll:true});
     pinInput.current?.select();
     setPinCaret(0);
   }
   finally{setBusy(false);}
 }

 async function submit(action:()=>Promise<void>){
   setBusy(true);setMessage("");
   try{await action();setEditing(null);setConfirm(false);}
   catch(error){setMessage((error as Error).message);}
   finally{setBusy(false);}
 }

 return <section className={`profile-picker ${initial?"profile-picker-initial":""}`}>
   {initial&&family&&<h1>Tu grupo</h1>}
   {showcase&&activeProfile?<ProfileShowcase active={activeProfile} profiles={profiles} onBack={()=>setShowcase(false)}/>:
   gallery&&editing?<ProfileAvatarGallery selected={avatarKey??undefined} onBack={()=>setGallery(false)} onPick={(avatar,key)=>{
     setAvatarKey(key??null);setEditing({...editing,avatar});setGallery(false);
   }}/>:account?<form className="profile-editor family-form profile-auth" onSubmit={event=>{event.preventDefault();if(busy)return;void submit(async()=>{
     const result=account.profile
       ? await familyRequest(account.profile.cloud?"claim":"add",{profileId:account.profile.id,localId:account.profile.id,handle,pin,remember})
       : await familyRequest("login",{handle,pin,remember});
     const id=result.selected;
     if(!id)throw new Error("No se pudo abrir el perfil.");
     onChanged();onSelect(id);setAccount(null);setPin("");setHandle("");
   });}}>
     {formBar(closeForm)}
     <div className="profile-auth-heading">
       {account.profile&&<ProfileAvatar profile={account.profile}/>}
       <h2>{formTitle}</h2>
       <p>{account.profile?"Tu nombre de perfil se conserva. Usa tu @usuario y PIN para entrar desde cualquier dispositivo.":"Entra con tu @usuario y el PIN de tu perfil."}</p>
     </div>
     {accountFields()}
     {rememberOption}
     {message&&<p className="profile-auth-error" role="alert">{message}</p>}
     <div className="profile-auth-actions">
       <button className="profile-auth-primary" disabled={busy||handle.length<3||pin.length!==4}>{busy?"Conectando…":account.profile?"Guardar y entrar":"Entrar"}</button>
       {account.profile&&!account.profile.cloud&&<button type="button" disabled={busy} onClick={()=>keepLocal(account.profile!,account.edit)}>Seguir en este equipo</button>}
     </div>
   </form>:family?<div className="profile-family-view">
     <button className="profile-tool profile-tool-back" type="button" data-tv-back onClick={()=>setFamily(false)}><ArrowLeft size={16}/> Perfiles</button>
     <FamilyPanel active={initial?undefined:active} profiles={profiles} onChanged={onChanged} onSelect={onSelect}/>
   </div>:!editing?<div className="profile-stage" data-unlocking={!!unlock}>
   <div className="profile-selection" inert={!!unlock} aria-hidden={!!unlock||undefined}>
     {initial&&<h1>{manage?"Editar perfiles":"¿Quién está viendo?"}</h1>}
     <div className="profile-picker-content" data-managing={manage}>
     <div className="profile-tools" aria-label="Opciones de perfiles">
       <button className="profile-tool" type="button" onClick={()=>{setAccount({});setHandle("");setPin("");setMessage("");setRemember(false);}}><LogIn size={16}/> Iniciar sesión</button>
       {!initial&&activeProfile&&<button className="profile-tool" type="button" onClick={()=>{setMessage("");setShowcase(true);}}><UserRound size={16}/> Mi perfil</button>}
       <button className="profile-tool" type="button" aria-pressed={manage} onClick={()=>setManage(value=>!value)}>
         {manage?<Check size={16}/>:<Pencil size={15}/>} {manage?"Listo":"Editar"}
       </button>
       <button className="profile-tool" type="button" onClick={()=>{setManage(false);setMessage("");setFamily(true);}}><UsersRound size={17}/> Grupo</button>
     </div>
     <div className="profile-choices" aria-label="Perfiles disponibles">
     {profiles.map(profile=><div className="profile-choice" key={profile.id} data-morphing={unlock?.profile.id===profile.id}>
       <button className="profile-enter" aria-label={manage?`Editar ${profile.name}`:profile.name} onClick={event=>void choose(profile,manage,event.currentTarget)}>
         <ProfileAvatar profile={profile}/><span>{profile.name}</span>
       </button>
       {(manage||(profile.locked&&!profile.remembered)||(!initial&&active===profile.id))&&<span className="family-profile-mark" title={manage?"Editar":profile.locked&&!profile.remembered?"Protegido con PIN":"Perfil activo"}>
         {manage?<Pencil size={13}/>:profile.locked&&!profile.remembered?<LockKeyhole size={13}/>:<Check size={14}/>}
       </span>}
       {!profile.cloud&&profiles.some(item=>item.cloud)&&<span className="profile-local-label">En este equipo</span>}
       {profile.loginName&&<span className="profile-choice-handle">@{profile.loginName}</span>}
     </div>)}
     <button className="profile-enter" onClick={()=>{setMessage("");setFamily(false);setChangingPin(false);setHandle("");setPin("");setRemember(false);setSyncNew(true);setAvatarKey(undefined);setEditing({id:crypto.randomUUID(),name:"",color:"#303030"});}}>
       <span className="profile-avatar profile-add"><Plus/></span><span>Añadir perfil</span>
     </button>
   </div></div></div>
   {unlock&&<form className="profile-unlock" aria-label={`Abrir perfil de ${unlock.profile.name}`}
     onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();cancelUnlock();}}}
     onSubmit={event=>{event.preventDefault();void unlockProfile();}}>
     <div className="profile-unlock-avatar" ref={unlockAvatar}><ProfileAvatar profile={unlock.profile}/></div>
     <div className="profile-unlock-details">
       <h2>{unlock.profile.name}</h2>
       <label className="profile-pin-label">
         <span>PIN del perfil</span>
         <span className="profile-pin-control" data-length={pinLength}>
           <input ref={pinInput} required type="text" autoComplete="off" inputMode="numeric" spellCheck={false}
             pattern="[0-9]{4,8}" maxLength={8} value={pin} readOnly={busy} aria-invalid={!!message||undefined}
             onChange={event=>{
               setPin(event.target.value.replace(/\D/g,""));
               setPinCaret(event.target.value.slice(0,event.target.selectionStart??undefined).replace(/\D/g,"").length);
               if(message)setMessage("");
             }}
             onSelect={event=>setPinCaret(event.currentTarget.selectionStart??0)}
             onClick={event=>{
               const input=event.currentTarget;
               const rect=input.getBoundingClientRect();
               const position=Math.max(0,Math.min(pin.length,Math.floor((event.clientX-rect.x)/rect.width*pinLength)));
               input.setSelectionRange(position,Math.min(pin.length,position+1));
               setPinCaret(position);
             }}/>
           <span className="profile-pin-slots" aria-hidden="true">
             {Array.from({length:pinLength},(_,index)=><span className="profile-pin-slot" key={index}
               data-current={index===Math.min(pinCaret,pinLength-1)}>{pin[index]||""}</span>)}
           </span>
         </span>
       </label>
       {message&&<p className="profile-unlock-error" role="alert">{message}</p>}
       {rememberOption}
       <div className="profile-unlock-actions">
         <button type="submit" disabled={busy||pin.length<4}>{busy?"Comprobando…":"Abrir perfil"}</button>
         <button type="button" className="profile-unlock-back" disabled={busy} onClick={cancelUnlock}><ArrowLeft size={15}/> Volver</button>
       </div>
     </div>
   </form>}
   </div>:<form className="profile-editor profile-auth" onSubmit={event=>{event.preventDefault();if(!confirm&&!busy)void submit(async()=>{
     const selected=await onSave({...editing,name:editing.name.trim()},isNew&&syncNew?{handle,pin,remember}:undefined);
     if(isNew&&!syncNew)declineHandle(selected||editing.id);
     if(avatarKey!==undefined&&(editing.cloud||isNew&&syncNew)&&selected)
       void familyRequest("profile-card-avatar",{profileId:selected,avatarKey}).catch(()=>{});
     if(changingPin)await familyRequest("pin",{profileId:editing.id,pin});
     onChanged();
   });}}>
     {formBar(closeForm)}
     <div className="profile-auth-heading">
       <h2>{formTitle}</h2>
       {!isNew&&editing.loginName&&<p>@{editing.loginName}</p>}
     </div>
     <div className="profile-auth-avatar">
       <button type="button" disabled={busy} onClick={()=>{setMessage("");setGallery(true);}}>
         <ProfileAvatar profile={editing}/><span>Elegir avatar <ChevronRight size={15}/></span>
       </button>
       {editing.avatar&&<button className="profile-avatar-remove" type="button" disabled={busy} onClick={()=>{setAvatarKey(null);setEditing({...editing,avatar:undefined});}}>Quitar foto</button>}
     </div>
     <label className="profile-auth-field">Nombre del perfil<input required maxLength={40} placeholder="¿Cómo te llamas?" value={editing.name} disabled={busy} onChange={event=>setEditing({...editing,name:event.target.value})}/></label>
     {isNew&&<>
       <button type="button" className="profile-cloud-toggle" role="switch" aria-checked={syncNew} aria-label="Sincronización en la nube"
         disabled={busy} onClick={()=>setSyncNew(current=>!current)}>
         <Cloud size={19}/><span><strong>Sincronización en la nube</strong><small>Continúa desde cualquier dispositivo.</small></span><i aria-hidden="true"/>
       </button>
       {syncNew&&<>{accountFields()}{rememberOption}</>}
     </>}
     {editing.cloud&&!confirm&&<div className="family-pin-edit">
       <button type="button" disabled={busy} onClick={()=>{setChangingPin(value=>!value);setPin("");}}><LockKeyhole size={15}/> {editing.locked?"Cambiar PIN":"Poner PIN"}</button>
       {editing.remembered&&<button type="button" disabled={busy} onClick={()=>void submit(async()=>{
         await familyRequest("forget-profile",{profileId:editing.id});
         setRemembered(current=>new Set([...current].filter(id=>id!==editing.id)));onChanged();
       })}>Dejar de recordar el PIN</button>}
       {changingPin&&<label>{"PIN nuevo"}
         <input type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required value={pin}
           onChange={event=>setPin(event.target.value.replace(/\D/g,""))}/>
       </label>}
     </div>}
     {message&&<p className="profile-auth-error" role="alert">{message}</p>}
     {confirm?<div className="profile-delete-confirm">
       <p>¿Eliminar a {editing.name} y su historial y lista?</p>
       <button type="button" disabled={busy} onClick={()=>void submit(()=>onRemove(editing.id))}>Eliminar perfil</button>
       <button type="button" data-tv-back disabled={busy} onClick={()=>setConfirm(false)}>Cancelar</button>
     </div>:<div className="profile-auth-actions">
       <button className="profile-auth-primary" disabled={busy||!editing.name.trim()||isNew&&syncNew&&(handle.length<3||pin.length!==4)}>
         {busy?"Guardando…":isNew?syncNew?"Crear perfil":"Crear perfil en este equipo":"Guardar cambios"}
       </button>
       <button type="button" disabled={busy} onClick={closeForm}>Cancelar</button>
       {profiles.length>1&&profiles.some(item=>item.id===editing.id)&&<button type="button" disabled={busy} onClick={()=>setConfirm(true)}><Trash2 size={16}/> Eliminar</button>}
     </div>}
   </form>}
   {message&&!unlock&&!editing&&!account&&<p role="alert" className="profile-error">{message}</p>}
 </section>;
}
