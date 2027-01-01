import {storedProviders} from "./provider-accounts";
import { mediaKey,type ProviderConfig } from "./types";
import {playbackExample,playbackExampleUrl} from "./demo";
import {libraryId,libraryProvider,retiredLibraryIds} from "./open-media";
import {nuvioPluginPresets} from "./luma/nuvio-plugins";
import {stremioPresets} from "./stremio-presets";
export {webStreamrMbgDefault} from "./stremio-presets";

export const defaultProviders: ProviderConfig[] = [
 libraryProvider,
 {id:"943f5671-9627-433f-87db-1f11b8bb4203",name:"Vídeo de prueba · MDN",kind:"direct",url:playbackExampleUrl,
  mediaKey:mediaKey(playbackExample),priority:5,enabled:true,builtin:true},
 ...stremioPresets,
];
export async function getProviders():Promise<ProviderConfig[]> {
 const stored=await storedProviders();
 const presets=process.env.LUMA_NUVIO_PLUGINS==="1"?[...defaultProviders,...nuvioPluginPresets]:defaultProviders;
 const merged=presets.map(preset=>{
   const saved=stored.find(item=>item.id===preset.id&&item.kind===preset.kind)
     ?? stored.find(item=>preset.url!=="" && item.url===preset.url);
   if(!saved)return preset;
   if(preset.id===libraryId)return {...preset,enabled:saved.enabled,priority:saved.priority};
   if(preset.kind==="nuvio-plugin")return {...preset,enabled:saved.enabled,priority:saved.priority};
   return {...preset,...saved,builtin:true};
 });
 const ids=new Set(merged.map(c=>c.id));
 return [...merged,...stored.filter(c=>!ids.has(c.id)&&c.kind!=="nuvio-plugin"&&!retiredLibraryIds.has(c.id))];
}
