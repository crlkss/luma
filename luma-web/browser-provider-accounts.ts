import type {Profile} from "@/lib/types";
import {readDeviceRecord,writeDeviceRecord} from "@/lib/luma/device-vault";
import {providerMap,sameProviderMap,type ProviderMap} from "@/lib/luma/provider-sync";
import {mergeWebProviders,webProviderDefaults,type WebProvider} from "./stremio-settings";

type ProviderStore={providers:WebProvider[]};
type ScopedData={rows:WebProvider[];baseline:ProviderMap};
type Family={isCloud(id:string):boolean;mediaSession():{profile:string}|undefined};
type AccountRequest={profile:string;operation:string;importLegacy?:boolean;expected?:ProviderMap;providers?:ProviderMap};
const scopeKey=(id:string)=>"luma:provider-account:"+id;
const empty=():ScopedData=>({rows:[],baseline:{}});
export function browserProviderAccounts<T extends ProviderStore>(family:Family,commit:(store:T)=>void){
 let selected="";
 let scoped=empty();
 let selection=0;
 const activeScope=()=>selected&&selected!=="!locked"&&family.mediaSession()?.profile!==selected?"!locked":selected;
 function requireScope(){const scope=activeScope();if(scope==="!locked")throw Error("Abre tu perfil con su PIN.");return scope;}
 async function selectProviderScope(profile:Profile){
   const next=profile.needsPin?"!locked":family.isCloud(profile.id)?profile.id:"";
   if(selected===next)return;
   const version=++selection;selected=next;scoped=empty();
   if(next&&next!=="!locked"){
     const saved=await readDeviceRecord<ScopedData>(scopeKey(next)).catch(()=>undefined);
     if(version===selection&&saved)scoped=saved;
   }
 }
 const providersFor=(store:T)=>activeScope()?mergeWebProviders([...store.providers.filter(row=>row.kind!=="stremio"),...(activeScope()==="!locked"?[]:scoped.rows)]):store.providers;
 async function saveProvider(store:T,item:WebProvider){
   const scope=item.kind==="stremio"?requireScope():"";
   if(scope){const next={...scoped,rows:[...scoped.rows.filter(row=>row.id!==item.id),item]};scoped=next;await writeDeviceRecord(scopeKey(scope),next);}
   else{store.providers=[...store.providers.filter(row=>row.id!==item.id),item];commit(store);}
 }
 async function removeProvider(store:T,item:WebProvider){
   const scope=requireScope();if(!scope)throw Error("Abre tu perfil.");
   if(item.builtin)return saveProvider(store,{...item,enabled:false});
   const next={...scoped,rows:scoped.rows.filter(row=>row.id!==item.id)};scoped=next;await writeDeviceRecord(scopeKey(scope),next);
 }
 async function providerAccount(body:AccountRequest,store:T){
   const scope=requireScope();if(scope!==body.profile||!scope)throw Error("Abre tu perfil con su PIN.");
   const version=selection;
   if(body.operation==="read"){
     if(body.importLegacy&&!scoped.rows.length&&!Object.keys(scoped.baseline).length&&!await readDeviceRecord("luma:provider-legacy-owner")){
       if(version!==selection||activeScope()!==scope)throw Error("El perfil cambió.");
       const defaults=new Map(webProviderDefaults.map(row=>[row.id,row.url]));
       const imported=store.providers.filter(row=>row.kind==="stremio"&&row.url&&defaults.get(row.id)!==row.url);
       if(imported.length){const next={...scoped,rows:imported};scoped=next;await writeDeviceRecord(scopeKey(scope),next);await writeDeviceRecord("luma:provider-legacy-owner",scope);}
       if(version!==selection||activeScope()!==scope)throw Error("El perfil cambió.");
     }
     return {current:providerMap(scoped.rows),baseline:scoped.baseline};
   }
   if(body.operation!=="apply"||!body.expected||!body.providers)throw Error("Operación inválida");
   if(!sameProviderMap(providerMap(scoped.rows),body.expected))return {applied:false};
   const clean=providerMap(Object.values(body.providers));
   if(!sameProviderMap(clean,body.providers))throw Error("Configuración remota inválida");
   const next={rows:Object.values(clean) as WebProvider[],baseline:clean};scoped=next;await writeDeviceRecord(scopeKey(scope),next);return {applied:true};
 }
 return {selectProviderScope,providersFor,saveProvider,removeProvider,providerAccount,isScoped:()=>!!activeScope()};
}
