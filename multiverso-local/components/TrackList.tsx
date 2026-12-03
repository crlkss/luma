"use client";

import { useLayoutEffect,useRef,useState } from "react";
import { ChevronDown, ChevronUp, Check } from "lucide-react";
import { trackLabel, trackLanguage } from "@/lib/track-language.cjs";

type Track = { id: number; lang?: string; title?: string; selected?: boolean; external?: boolean; forced?: boolean; "hearing-impaired"?: boolean };

export function useTrackHighlight(selection: string | number | null, rows: number) {
  const list=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const container=list.current;
    if(!container)return;
    const update=()=>{
      const row=container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      container.toggleAttribute("data-selection",!!row);
      if(!row)return;
      container.style.setProperty("--track-top",row.offsetTop+"px");
      container.style.setProperty("--track-height",row.offsetHeight+"px");
    };
    update();
    const resize=new ResizeObserver(update);
    resize.observe(container);
    for(const row of container.querySelectorAll("button"))resize.observe(row);
    return()=>resize.disconnect();
  },[selection,rows]);
  return list;
}

export default function TrackList({ tracks, originalLanguage, onSelect, subtitles = false, automatic = false, onAutomatic }: {
  tracks: Track[]; originalLanguage?: string; onSelect: (track?: Track) => void; subtitles?: boolean; automatic?:boolean; onAutomatic?:()=>void;
}) {
  const [expanded, setExpanded] = useState(false);
  const currentTrack=tracks.find(track=>track.selected)?.id;
  const selectedKey=automatic?"auto":currentTrack??(subtitles?"off":null);
  const list=useTrackHighlight(selectedKey,expanded?tracks.length+1:tracks.length);
  const original = trackLanguage(originalLanguage);
  const preferred = [original !== "und" ? original : "", "es-419", "es-ES", "en", "es"];
  const rank = (code: string) => {
    const index = preferred.indexOf(code);
    return index === -1 ? code === "und" ? 20 : 10 : index;
  };
  const items = tracks.map(track => {
    const code = trackLanguage(track.lang, track.title);
    const name = trackLabel(code);
    return { track, code, name };
  }).sort((a,b) => rank(a.code) - rank(b.code) || a.name.localeCompare(b.name,"es"));
  const groups = Array.from(new Set(items.map(item => item.code)));
  const first = groups.slice(0,5);
  const active = items.find(item => item.track.selected)?.code;
  if (active && !first.includes(active)) first[4] = active;
  return <div ref={list} className="subtitle-tracks compact-track-list animated-track-list"><span className="player-track-highlight" aria-hidden="true"/>
    {onAutomatic&&<button className="native-track" aria-pressed={automatic} onClick={onAutomatic}>
      <span>Automáticos</span>{automatic&&<Check size={16} aria-hidden="true"/>}
    </button>}
    {subtitles&&<button className="native-track" aria-pressed={!automatic&&!active} onClick={()=>onSelect()}>
      <span>Desactivados</span>{!automatic&&!active&&<Check size={16} aria-hidden="true"/>}
    </button>}
    {items.filter(item=>expanded||first.includes(item.code)).map(({ track, code, name })=>{
      const same = items.filter(item=>item.code===code);
      const ordinal = same.findIndex(item=>item.track.id===track.id)+1;
      return <button className="native-track" aria-pressed={!!track.selected&&!automatic} key={track.id} onClick={()=>onSelect(track)}>
        <span>{name}{code===original&&code!=="und"&&<small>Original</small>}{track.external&&<small>Fuente externa</small>}
          {track.forced?<small>Forzado</small>:track["hearing-impaired"]?<small>SDH</small>:
            same.length>1?<small>Pista {ordinal}</small>:null}</span>
        {track.selected&&!automatic&&<Check size={17} aria-hidden="true"/>}
      </button>;
    })}
    {groups.length>5&&<button className="native-track track-list-more" aria-expanded={expanded}
      onClick={()=>setExpanded(open=>!open)}>{expanded?<ChevronUp size={16}/>:<ChevronDown size={16}/>}
      {expanded?"Ver menos":`Más idiomas (${groups.length-5})`}</button>}
  </div>;
}
