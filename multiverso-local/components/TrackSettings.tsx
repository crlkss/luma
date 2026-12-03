"use client";

import { useState } from "react";
import { trackLabel,trackLanguage } from "@/lib/track-language.cjs";
import MenuSelect from "./MenuSelect";

const options=["original","es-419","es-ES","es","en","ja","ko","fr","de","it","pt","zh","ru","ar"];
type TrackSettings={audio:string[];subtitles:string[]};
const defaults=["original","es-419"];
const key=(profile:string)=>"prisma:track-settings:"+encodeURIComponent(profile);
export function readTrackSettings(profile:string):TrackSettings{
  try{
    const stored=JSON.parse(localStorage.getItem(key(profile))||"null");
    const clean=(value:unknown)=>Array.isArray(value)?[...new Set(value.filter(code=>options.includes(code)))].slice(0,2):defaults;
    return {audio:clean(stored?.audio),subtitles:clean(stored?.subtitles)};
  }catch{return {audio:defaults,subtitles:defaults};}
}
export function resolveTrackSettings(languages:string[],original?:string){
  return [...new Set(languages.map(code=>trackLanguage(code==="original"?original:code)).filter(code=>code!=="und"))];
}
export default function TrackSettingsForm({profile}:{profile:string}){
  const [settings,setSettings]=useState(()=>readTrackSettings(profile));
  return <section className="prisma-track-settings" aria-label="Idiomas de búsqueda">
    <h3>Idiomas de búsqueda</h3>
    {(["audio","subtitles"] as const).map(type=><fieldset key={type}>
      <legend>{type==="audio"?"Audio":"Subtítulos"}</legend>
      {[0,1].map(index=><div className="track-setting-field" key={index}>
        <span>{index===0?"Primera opción":"Segunda opción"}</span>
        <MenuSelect label={index===0?"Primera opción":"Segunda opción"} value={settings[type][index]||""} onChange={value=>{
          const values=[...settings[type]];
          values[index]=value;
          const next={...settings,[type]:[...new Set(values.filter(Boolean))]};
          localStorage.setItem(key(profile),JSON.stringify(next));
          setSettings(next);
        }} options={[{value:"",label:"Ninguno"},...options.map(code=>({value:code,label:code==="original"?"Idioma original":trackLabel(code)}))]}/>
      </div>)}
    </fieldset>)}
  </section>;
}
