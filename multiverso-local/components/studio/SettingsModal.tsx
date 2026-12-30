"use client";

import {useRef,useState,type ComponentProps,type ReactNode} from "react";
import {ArrowUpRight,Cast,FolderOpen,Languages,Layers3,Link2,MonitorPlay,RefreshCw,SlidersHorizontal} from "lucide-react";
import {platforms,type Platform,type Progress,type ProviderConfig} from "@/lib/types";
import LumaReleaseSetting from "../LumaReleaseSetting";
import LumaLibrarySetting from "../LumaLibrarySetting";
import {LumaDiscordSetting} from "../LumaDiscord";
import MenuSelect from "../MenuSelect";
import TrackSettingsForm from "../TrackSettings";
import Modal from "./Modal";

export type SettingsTab="general"|"languages"|"sources"|"library";
export type Theme="prisma"|Platform;
type ReleaseProps=ComponentProps<typeof LumaReleaseSetting>;
type Props={
  close:()=>void; settingsTab:SettingsTab; setSettingsTab:(value:SettingsTab)=>void;
  sources:ReactNode; web:boolean; television:boolean; theme:Theme; selectTheme:(theme:Theme)=>void;
  soundEffects:boolean; setSoundEffects:(enabled:boolean)=>void;
  releaseNotice:{release?:ReleaseProps["release"]}; showReleaseNotice:()=>void; lumaUpdate:ReleaseProps["update"];
  profile:string; progress:Progress[]; providers:ProviderConfig[]; status?:{tmdb?:boolean;tvdbConfigured?:boolean}|null;
  openCastReceiver:()=>void; onSetup:()=>void; onLibrary:()=>void; onReferences:()=>void;
  renewMetadata:()=>void; onDiagnostics:()=>void;
};

export default function SettingsModal({close,settingsTab,setSettingsTab,sources,web,television,theme,selectTheme,
  soundEffects,setSoundEffects,releaseNotice,showReleaseNotice,lumaUpdate,profile,progress,providers,status,
  openCastReceiver,onSetup,onLibrary,onReferences,renewMetadata,onDiagnostics}:Props){
  const settingsBody=useRef<HTMLDivElement>(null);
  const [externalPlayer,setExternalPlayer]=useState(()=>{try{return localStorage.getItem("luma:ios-player:v2")||"ask";}catch{return "ask";}});
  const [notificationPermission,setNotificationPermission]=useState(()=>typeof Notification!=="undefined"?Notification.permission:"unsupported");
  const installedWeb=web&&typeof window!=="undefined"&&(window.matchMedia("(display-mode: standalone)").matches||(navigator as Navigator&{standalone?:boolean}).standalone===true);
  const tabs=[{id:"general",label:"General",icon:SlidersHorizontal},{id:"languages",label:"Idiomas",icon:Languages},{id:"sources",label:"Fuentes",icon:Link2},{id:"library",label:"Biblioteca",icon:FolderOpen}] as const;
  return (
        <Modal title="Ajustes" className="prisma-settings-modal" close={close} wide>
          <nav className="settings-tabs" aria-label="Secciones de ajustes">
            {tabs.map(({id,label,icon:Icon})=><button key={id} type="button"
              aria-pressed={settingsTab===id} aria-controls={"settings-"+id} onClick={()=>{
                setSettingsTab(id);if(settingsBody.current)settingsBody.current.scrollTop=0;
              }}><Icon size={17}/><span>{label}</span></button>)}
          </nav>
          <div className="settings-scroll" ref={settingsBody}>
          <section className="settings-section" id="settings-general" hidden={settingsTab!=="general"}>
          {!television && !web && <LumaReleaseSetting release={releaseNotice.release} show={showReleaseNotice} update={lumaUpdate}/>}
          <h3>Experiencia</h3>
          <section className="prisma-appearance" aria-labelledby="prisma-appearance-heading">
            <div>
              <h3 id="prisma-appearance-heading">Apariencia</h3>
              <p>Elige qué diseño abre Luma. Los temas de plataforma también activan sus diseños propios al explorar.</p>
            </div>
            <MenuSelect label="Tema de inicio" value={theme} onChange={value=>selectTheme(value as Theme)}
              options={[{label:"Luma",value:"prisma"},...platforms.map(item=>({label:item.name,value:item.id}))]}/>
          </section>
          <label className="prisma-sound-setting">
            <span><strong>Sonidos de interfaz</strong><small>{television?"Navegación con el mando, mensajes e invitaciones.":"Toques, mensajes e invitaciones."}</small></span>
            <input type="checkbox" checked={soundEffects} onChange={event=>{
              const enabled=event.currentTarget.checked;
              setSoundEffects(enabled);
              localStorage.setItem("prisma:sound-effects",enabled?"on":"off");
            }}/>
          </label>
          {web&&<section className="prisma-appearance" aria-label="Reproductor externo en iPhone y iPad">
            <div><h3>Reproductor en iPhone y iPad</h3><p>Elige la aplicación que usará Luma para abrir tus vídeos.</p></div>
            <MenuSelect label="Reproductor externo" value={externalPlayer} onChange={value=>{setExternalPlayer(value);try{if(value==="ask")localStorage.removeItem("luma:ios-player:v2");else localStorage.setItem("luma:ios-player:v2",value);}catch{}}}
              options={[{label:"Preguntar",value:"ask"},{label:"Outplayer",value:"outplayer"},{label:"VLC",value:"vlc"},{label:"Infuse",value:"infuse"}]}/>
          </section>}
          {installedWeb&&notificationPermission!=="unsupported"&&<section className="prisma-appearance" aria-label="Regresar desde el reproductor">
            <div><h3>Regresar a Luma</h3><p>Deja un acceso silencioso en el Centro de notificaciones mientras ves un vídeo.</p></div>
            <button type="button" className="secondary" disabled={notificationPermission==="granted"||notificationPermission==="denied"} onClick={()=>void Notification.requestPermission().then(setNotificationPermission)}>{notificationPermission==="granted"?"Activado":notificationPermission==="denied"?"Bloqueado en iOS":"Activar acceso"}</button>
          </section>}
          {!web&&<LumaDiscordSetting/>}
          <h3 className="settings-subheading">Herramientas</h3>
          <div className="prisma-settings-links settings-tools">
            <button className="secondary" onClick={openCastReceiver}><Cast size={17}/> Recibir en esta pantalla</button>
            <button className="secondary" onClick={onSetup}><Link2 size={16}/> Asistente de configuración</button>
            <button className="secondary" onClick={onLibrary}><FolderOpen size={16}/> Mi biblioteca</button>
            <button className="secondary" onClick={onReferences}><ArrowUpRight size={16}/> Referencias</button>
          </div>
          {television?<details className="settings-add-source tv-settings-status">
            <summary>Estado de Luma y novedades</summary>
            <LumaReleaseSetting release={releaseNotice.release} show={showReleaseNotice} update={lumaUpdate}/>
            <div className="tv-system-status">
              <span>{status?.tmdb?"TMDB conectado":"Cinemeta · Sin cuenta"}</span>
              <span>{providers.filter(p=>p.enabled).length} fuentes activas</span>
            </div>
            <button type="button" className="secondary" onClick={renewMetadata}><RefreshCw size={16}/> Renovar metadatos</button>
            <button type="button" className="secondary" onClick={onDiagnostics}>Diagnóstico de TV</button>
          </details>:<>
          <h3>Estado de Luma</h3>
          <div className="settings-summary">
            <div>
              <Layers3 />
              <strong>Catálogo</strong>
              <span>
                {status?.tmdb ? "TMDB conectado" : "Cinemeta · Sin cuenta"}
                {status?.tvdbConfigured&&<> · <a href="https://thetvdb.com/" target="_blank" rel="noreferrer">TheTVDB</a></>}
              </span>
            </div>
            <div>
              <MonitorPlay />
              <strong>Reproductor</strong>
              <span>HTTP · HLS · DASH</span>
            </div>
            <div>
              <Link2 />
              <strong>Fuentes</strong>
              <span>{providers.filter((p) => p.enabled).length} activas</span>
            </div>
          </div>
          <p className="muted">
            Credenciales guardadas en este equipo. Disponibilidad:
            México. Los metadatos se renuevan al consultarlos tras 6 horas;
            puedes forzar su renovación.
          </p>
          <button className="secondary" onClick={renewMetadata}>
            <RefreshCw size={16} /> Renovar metadatos
          </button>
          </>}
          </section>
          <section className="settings-section" id="settings-languages" hidden={settingsTab!=="languages"}>
            <TrackSettingsForm key={profile} profile={profile}/>
          </section>
          <section className="settings-section" id="settings-library" hidden={settingsTab!=="library"}>
            <LumaLibrarySetting progress={progress} web={web}/>
          </section>
          <section className="settings-section" id="settings-sources" hidden={settingsTab!=="sources"}>
            {sources}
          </section>
          </div>
        </Modal>
  );
}
