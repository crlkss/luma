import {trackLabel} from "@/lib/track-language.cjs";
import MenuSelect from "../MenuSelect";
import type {useNativeSubtitleSync} from "./useNativeSubtitleSync";

type Props={
  sync:ReturnType<typeof useNativeSubtitleSync>;
  supportsSync:boolean;
  syncPhase?:string;
  delay:number;
  onAdjust:(seconds:number)=>void;
  onReset:()=>void;
  onUpload:(file:File)=>Promise<void>;
  alternate?:{
    httpOnly:boolean;setHttpOnly:(enabled:boolean)=>void;available:number;busy:boolean;
    searching:boolean;preferredLanguage:string;originalLanguage:string;message:string;
    find:(language:string)=>Promise<void>;
  };
};

export default function NativeSubtitleSettings({sync,supportsSync,syncPhase,delay,onAdjust,onReset,onUpload,alternate}:Props){
  const {autoSync,setAutomaticSync,syncing,syncStatus,syncSeconds,canSync,syncSubtitles,stopSync,clearSyncStatus}=sync;

  return (
    <section className="subtitle-settings-screen" data-syncing={syncing} aria-label="Ajustes de subtítulos">
     <div className="subtitle-sync-actions" aria-busy={syncing}>
       <span className="sync-mark sync-wave" data-listening={syncing} aria-hidden="true">
         <i/><i/><i/><i/><i/>
       </span>
       <output className="sync-offset" aria-label="Desfase de subtítulos">{delay>0?"+":""}{delay.toFixed(1)} <small>s</small></output>
       {syncing?<p role="status">{syncStatus||(syncPhase==="matching"?"Comparando con el diálogo…":"Escuchando voces…")}
         {" "}<span aria-hidden="true">{Math.floor(syncSeconds/60)}:{String(syncSeconds%60).padStart(2,"0")}</span></p>:
         syncStatus&&<p role="status">{syncStatus}</p>}
       <button className="sync-apply" disabled={!canSync||!supportsSync} onClick={()=>{
         if(!syncing){void syncSubtitles();return;}
         stopSync();
       }}>
         {syncing?"Detener sincronización":syncStatus?"Volver a sincronizar":"Sincronizar"}
       </button>
       <label><input type="checkbox" checked={autoSync} onChange={event=>setAutomaticSync(event.target.checked)}/> Ajustar automáticamente</label>
     </div>
     <details className="native-advanced subtitle-timing">
       <summary>Ajuste manual y archivo</summary>
       <div>
         <button aria-label="Adelantar subtítulos 0.1 segundos" onClick={()=>onAdjust(-.1)}>−</button>
         <button aria-label="Retrasar subtítulos 0.1 segundos" onClick={()=>onAdjust(.1)}>+</button>
         <button aria-label="Restablecer sincronización" onClick={()=>{clearSyncStatus();onReset();}}>Restablecer</button>
       </div>
     <label className="subtitle-file-label">Añadir archivo
       <input type="file" accept=".srt,.vtt,.ass,.ssa" onChange={async event=>{
         const file=event.currentTarget.files?.[0];
         if(!file)return;
         await onUpload(file);
       }}/>
     </label>
     </details>
   {alternate&&<details className="native-advanced">
     <summary>Subtítulos de otras fuentes</summary>
     <label className="http-track-filter"><input type="checkbox" checked={alternate.httpOnly} disabled={alternate.busy}
       onChange={event=>alternate.setHttpOnly(event.target.checked)}/> Solo HTTP/HTTPS <small>{alternate.available} disponibles</small></label>
     <MenuSelect label="Idioma de subtítulos externos" value="" disabled={alternate.busy}
       onChange={value=>{if(value)void alternate.find(value);}}
       options={[{value:"",label:alternate.searching?"Buscando…":"Selecciona un idioma"},
         ...[...new Set([alternate.preferredLanguage,"es-419","es-ES","es","en",alternate.originalLanguage])].filter(code=>code!=="und")
           .map(code=>({value:code,label:trackLabel(code)+(code===alternate.preferredLanguage?" · Preferido":"")}))]}/>
     {alternate.message&&<p role="status">{alternate.message}</p>}
   </details>}
   </section>
  );
}
