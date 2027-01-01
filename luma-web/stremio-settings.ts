import {stremioPresets} from "@/lib/stremio-presets";
import type {ProviderConfig} from "@/lib/types";
import {libraryProvider,openSubtitles} from "./browser-sources";

export type AddonResource = string|{name:string;types?:string[];idPrefixes?:string[]};
export type WebProvider = ProviderConfig & {addonResources?:AddonResource[];addonTypes?:string[];addonPrefixes?:string[]};
const presetNames = new Set([
  "Luma Originals", "Nuve+", "Nuve Debrid", "Nuve Deluxe · TV", "Addon LATAM", "PenguPlay · HTTP", "LiteAIO", "YukiStreams · HTTP", "AIOStreams",
  "Primer Latino", "TorBox · AIOStreams", "LTAN · Anime", "AnimeLatam", "HDHub · HTTP", "AnimES · HTTP", "Torrentio", "MediaFusion",
]);
const knownManifestNotes:Record<string,string>={
  "Torrentio":"Configura tu enlace Stremio con reproducción HTTPS directa. La versión pública devuelve torrents.",
  "MediaFusion":"Puedes pegar el enlace de tu configuración con reproducción directa.",
  "HDHub · HTTP":"Puedes activarlo. Algunos resultados abren en la página del proveedor.",
  "AnimES · HTTP":"Puedes activarlo si la instancia responde desde tu navegador.",
  "AnimeLatam":"Pega un enlace vigente de AnimeLatam. La instancia anterior dejó de responder.",
};

export const webProviderDefaults:WebProvider[]=[
  {id:"luma-cinemeta-stremio",name:"Cinemeta",kind:"stremio",addonPlatform:"stremio",
    url:"https://v3-cinemeta.strem.io/manifest.json",enabled:true,priority:5,builtin:true,
    addonCatalogs:true,addonResources:["catalog","meta"],setupNote:"Catálogos y fichas de películas y series."},
  ...stremioPresets.filter(item=>presetNames.has(item.name)).map(item=>{
    const {name}=item;
    return {...item,enabled:false,addonPlatform:"stremio" as const,
      ...(name==="AnimeLatam"?{url:"",configureUrl:undefined}:{}),
      setupNote:knownManifestNotes[name]??item.setupNote};
  }),
  openSubtitles,libraryProvider,
];

export function mergeWebProviders(stored:WebProvider[]):WebProvider[]{
  const saved=new Map(stored.map(item=>[item.id,item]));
  const presets=webProviderDefaults.map(preset=>{
    const matching=saved.get(preset.id);
    const previous=(matching?.kind===preset.kind?matching:undefined)??(preset.url?stored.find(item=>item.url===preset.url&&item.kind===preset.kind):undefined);
    if(matching)saved.delete(matching.id);
    if(previous)saved.delete(previous.id);
    return previous?{...preset,...previous,builtin:true}:preset;
  });
  return [...presets,...saved.values()];
}
