import {Check, ExternalLink} from "lucide-react";
import type {Source} from "@/lib/types";
import {trackLabel,trackLanguage} from "@/lib/track-language.cjs";
import {isPrimerLatino} from "@/lib/stremio-presets";

export const vlcAppStore="https://apps.apple.com/mx/app/vlc-media-player/id650377962";

export function primerVlcLink(source:Source|undefined,device:Pick<Navigator,"userAgent"|"maxTouchPoints">){
  if(!source||source.kind==="torrent"||!isPrimerLatino(source.providerId,source.provider))return;
  const {userAgent,maxTouchPoints}=device;
  if(!/iPhone|iPad|iPod/i.test(userAgent)&&!(/Macintosh/i.test(userAgent)&&maxTouchPoints>1))return;
  try{
    const url=new URL(source.url);
    if(url.protocol==="https:"&&!url.username&&!url.password)
      return "vlc-x-callback://x-callback-url/stream?url="+encodeURIComponent(url.href);
  }catch{}
}

export function PrimerVlcAction({link,label="Abrir en VLC",onOpen}:{link:string;label?:string;onOpen:()=>void}){
  return <a className="secondary web-vlc-action" href={link} onClick={onOpen}>
    <ExternalLink size={16} aria-hidden="true"/> {label}
  </a>;
}

export type WebSubtitle=NonNullable<Source["subtitles"]>[number];
const variants:Record<string,string>={pob:"Portugués de Brasil",zht:"Chino tradicional",zhe:"Chino simplificado",scc:"Serbio",slo:"Eslovaco"};
const subtitleLabel=(code:string)=>variants[code]??trackLabel(code);
export function playbackTrackLabel(language:string,label:string,fallback:string){
  const code=trackLanguage(language,label);
  if(code==="und")return label&&!/^(default|unknown|und|por defecto)$/i.test(label)?label:fallback;
  const name=trackLabel(code), normalized=label.trim();
  if(!normalized||/^(default|por defecto)$/i.test(normalized)||[language,code,name].some(text=>text.toLowerCase()===normalized.toLowerCase()))return name;
  return `${name} · ${normalized}`;
}

export function PlaybackChoice({label,selected,onClick,detail,disabled}:{label:string;selected:boolean;onClick:()=>void;detail?:string;disabled?:boolean}){
  return <button type="button" className="native-track" aria-pressed={selected} onClick={onClick} disabled={disabled}>
    <span>{label}{detail&&<small>{detail}</small>}</span>{selected&&<Check size={16}/>}
  </button>;
}

export default function WebSubtitleMenu({embedded,remote,selected,loading,error,lookupError,onSelect,onRemote,onAuto,onOff,onRetry,onFile}:{
  embedded:{id:number;language:string;label:string;selected:boolean}[];
  remote:WebSubtitle[];selected:string;loading:boolean;error:string;lookupError:string;
  onSelect:(id:number)=>void;onRemote:(item:WebSubtitle)=>void;onAuto:()=>void;onOff:()=>void;onRetry:()=>void;onFile:(file:File)=>void;
}){
  const byLanguage=new Map<string,WebSubtitle[]>();
  for(const item of remote){
    const language=item.lang.toLowerCase();
    const normalized=trackLanguage(language,item.label);
    const code=variants[language]?language:trackLabel(normalized)==="Sin identificar"?"und":normalized;
    const choices=byLanguage.get(code)??[];
    choices.push(item);
    byLanguage.set(code,choices);
  }
  const priority=(code:string)=>code.startsWith("es")?0:code.startsWith("en")?1:2;
  const groups=[...byLanguage].sort(([a],[b])=>priority(a)-priority(b)||subtitleLabel(a).localeCompare(subtitleLabel(b),"es"));
  return <>
    <PlaybackChoice label="Automáticos" selected={selected==="auto"} onClick={onAuto}/>
    <PlaybackChoice label="Desactivados" selected={selected==="off"} onClick={onOff}/>
    {!!embedded.length&&<h4>Pistas del video</h4>}
    {embedded.map(track=><PlaybackChoice key={track.id} label={playbackTrackLabel(track.language,track.label,`Subtítulo ${track.id+1}`)}
      selected={selected!=="auto"&&selected!=="off"&&track.selected} onClick={()=>onSelect(track.id)}/>)}
    {!!groups.length&&<h4>Idiomas disponibles</h4>}
    {groups.map(([code,items])=>{
      const chosen=items.find(item=>item.url===selected)||items[0];
      const label=code==="und"?"Idioma sin identificar":subtitleLabel(code);
      return <div key={code} className="web-subtitle-language">
        <PlaybackChoice label={label} selected={chosen.url===selected} onClick={()=>onRemote(chosen)}/>
        {items.length>1&&<details>
          <summary>Otras versiones <span>{items.length-1}</span></summary>
          {items.filter(item=>item!==chosen).map((item,i)=><PlaybackChoice key={item.url}
            label={item.label||`Versión ${i+2}`} selected={item.url===selected} onClick={()=>onRemote(item)}/>)}
        </details>}
      </div>;
    })}
    {loading&&<p role="status">Cargando idiomas…</p>}
    {lookupError&&<p role="status">{lookupError} <button type="button" className="web-track-retry" onClick={onRetry}>Reintentar</button></p>}
    {!loading&&!lookupError&&!groups.length&&!embedded.length&&<p>Esta edición aún no ofrece subtítulos.</p>}
    {error&&<p role="status">{error}</p>}
    <label className="web-subtitle-file">Cargar archivo de subtítulos<input type="file" accept=".srt,.vtt,.ass,.ssa" onChange={event=>{
      if(event.currentTarget.files?.[0])onFile(event.currentTarget.files[0]);
      event.currentTarget.value="";
    }}/></label>
  </>;
}
