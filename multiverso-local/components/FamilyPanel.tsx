"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Check, Cloud, CloudOff, Copy, Link2, LoaderCircle, Plus, RefreshCw, UserRoundPlus, UsersRound } from "lucide-react";
import {familyRequest} from "@/lib/luma/family-client";
import {ProfileAvatar} from "./ProfileAvatar";
import type { Profile } from "@/lib/types";

export default function FamilyPanel({ profiles, active, onChanged, onSelect }: {
  profiles: Profile[];
  active?: string;
  onChanged: () => void;
  onSelect: (id: string) => void;
}) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof familyRequest>>>();
  const [mode, setMode] = useState<"create" | "join" | "local" | null>(null);
  const [code, setCode] = useState("");
  const [invite, setInvite] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const localProfiles = profiles.filter(profile => !profile.cloud);
  const [localId, setLocalId] = useState(localProfiles[0]?.id || "");
  const [pin, setPin] = useState("");
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [notice,setNotice]=useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let active=true;
    void familyRequest("status").then(result=>{if(active)setStatus(result);}).catch(error=>{if(active)setMessage(error.message);});
    return()=>{active=false;};
  }, []);
  const members=(status?.profiles??profiles).filter(profile=>profile.cloud);
  const lastSync=status?.lastSync?new Intl.DateTimeFormat("es",{hour:"numeric",minute:"2-digit"}).format(status.lastSync):"";
  const formTitle=mode==="create"?"Crear grupo":mode==="join"?"Unirme al grupo":"Mover perfil al grupo";

  async function run(action: string, values: object = {}) {
    setBusy(true);
    setMessage("");
    setNotice("");
    try {
      const result = await familyRequest(action, values);
      if (action === "share") {
        setInvite(result.code || "");
        setCopied(false);
        return;
      }
      setStatus(result);
      if(action==="refresh"&&!result.error)setNotice("Sincronización actualizada.");
      if (["create", "join", "add"].includes(action)) {
        setMode(null);
        setPin("");
      }
      if (result.selected) onSelect(result.selected);
      else onChanged();
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (mode === "create" || mode === "join") void run(mode, { url, key, code });
    if (mode === "local") void run("add", { localId, pin, handle });
  }

  return <section className="family-panel" aria-label="Grupo privado">
    <div className="family-welcome">
      <span className="family-icon">{status?.error?<CloudOff size={23}/>:status?.connected?<Cloud size={23}/>:<UsersRound size={23}/>}</span>
      <div className="family-heading">
        <div><h2>{status?.connected?"Tu grupo privado":"Conecta tus dispositivos"}</h2>
          <p>{status?.connected?"Comparte tu grupo para invitar a amigos y conserva tu progreso al cambiar de equipo.":"Crea un grupo para sincronizar perfiles o únete con la invitación de alguien que ya tenga uno."}</p>
        </div>
      </div>
      {status?.connected&&<div className="family-connection" data-error={!!status.error}>
        <i/>{status.error?"Sincronización pendiente":lastSync?`Última sincronización a las ${lastSync}`:"Grupo vinculado"}
      </div>}
    </div>
    {!status&&!message&&<div className="family-feedback" role="status"><LoaderCircle size={17} className="family-spin"/> Comprobando conexión…</div>}
    {!status&&message&&<div className="family-actions"><button type="button" disabled={busy} onClick={()=>void run("status")}><RefreshCw size={15}/> Reintentar</button></div>}
    {status&&!mode&&<div className="family-actions">
      {status.connected?<>
        <button className="family-primary" type="button" aria-expanded={!!invite} onClick={()=>invite?setInvite(""):void run("share")} disabled={busy}>
          <Link2 size={16}/>{invite?"Ocultar invitación":"Compartir invitación"}
        </button>
        <button type="button" onClick={()=>void run("refresh",{profileId:active})} disabled={busy}><RefreshCw size={15} className={busy?"family-spin":""}/> Actualizar</button>
        {localProfiles.length>0&&<button type="button" onClick={()=>{setLocalId(localProfiles[0].id);setMode("local");}} disabled={busy}>
          <UserRoundPlus size={16}/> Mover perfil
        </button>}
      </>:<>
        <button className="family-primary" type="button" onClick={()=>setMode("create")}><Plus size={17}/> Crear grupo</button>
        <button type="button" onClick={()=>setMode("join")}><Link2 size={16}/> Unirme con una clave</button>
      </>}
    </div>}
    {invite&&!mode&&<div className="family-share">
      <label>Clave de invitación<input value={invite} readOnly spellCheck={false} onFocus={event=>event.target.select()}/></label>
      <button type="button" className={copied?"family-done":""} onClick={async()=>{
        try{await navigator.clipboard.writeText(invite);setCopied(true);setNotice("Clave copiada.");}
        catch{setMessage("Puedes seleccionar y copiar la clave manualmente.");}
      }}>{copied?<Check size={16}/>:<Copy size={16}/>} {copied?"Copiada":"Copiar"}</button>
      <p>Compártela solo con las personas que quieras invitar.</p>
    </div>}
    {status?.connected&&!mode&&<section className="family-roster" aria-label="Perfiles del grupo">
      <h3>Perfiles del grupo <span>{members.length}</span></h3>
      {members.length===0?<p>Los perfiles aparecerán aquí cuando se añadan al grupo.</p>:members.map(member=>
        <div className="party-person" key={member.id}>
          <ProfileAvatar profile={member}/>
          <span className="party-person-name"><strong>{member.name}</strong>
            <small>{member.locked?"Protegido con PIN":"PIN pendiente"}</small>
          </span>
        </div>)}
    </section>}
    {mode && <form key={mode} className="family-form family-step" onSubmit={submit} aria-busy={busy}>
      <h3>{formTitle}</h3>
      {mode === "create" && !status?.configured && <>
        <label>URL del proyecto Supabase<input type="url" placeholder="https://proyecto.supabase.co" required value={url} onChange={event => setUrl(event.target.value)}/></label>
        <label>Clave pública de Supabase<input required value={key} onChange={event => setKey(event.target.value)}/></label>
      </>}
      {mode === "join" && <label>Clave del grupo<input autoComplete="off" minLength={48} maxLength={1410} required value={code} onChange={event => setCode(event.target.value.trim())}/></label>}
      {mode === "local" && <label>Perfil para copiar<select value={localId} onChange={event => setLocalId(event.target.value)}>
        {localProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </select></label>}
      {mode === "local" && <label>Usuario<input required minLength={3} maxLength={32} pattern="[a-z0-9_\-]{3,32}" value={handle} onChange={event=>setHandle(event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g,""))}/></label>}
      {mode === "local" && <label>PIN de 4 dígitos<input type="password" autoComplete="new-password" inputMode="numeric" required pattern="[0-9]{4}" maxLength={4} placeholder="••••" value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, ""))}/></label>}
      {mode === "local" && <p>La copia del grupo incluye historial, Mi lista, notas y estrellas.</p>}
      <div className="family-actions">
        <button type="submit" className="family-primary" disabled={busy}>{busy?<LoaderCircle size={16} className="family-spin"/>:<ArrowRight size={16}/>} {busy ? "Conectando…" : mode === "join" ? "Unirme" : mode === "local" ? "Mover perfil" : "Crear grupo"}</button>
        <button type="button" disabled={busy} onClick={() => { setMode(null); setMessage(""); setPin(""); }}>Cancelar</button>
      </div>
    </form>}
    {notice&&!message&&<p className="family-feedback" role="status"><Check size={15}/> {notice}</p>}
    {(message || status?.error) && <p role="alert" className="profile-error">{message || status?.error}</p>}
  </section>;
}
