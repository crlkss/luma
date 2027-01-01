import {AsyncLocalStorage} from "node:async_hooks";
import {db,list,put} from "./db";
import {cloudProfileFlags,requireProfile} from "./profile-cloud";
import type {ProviderConfig} from "./types";
import {providerMap,sameProviderMap,type ProviderMap} from "./luma/provider-sync";
let selected:string|undefined;
const scopeContext=new AsyncLocalStorage<{namespace?:string}>();
function accountScope(profile:string){const flags=cloudProfileFlags(profile);return flags.needsPin?"!locked":flags.cloud?profile:undefined;}
export function withProviderScope<T>(profile:string|null,work:()=>T):T{
 const namespace=profile&&/^[\w-]{1,80}$/.test(profile)?accountScope(profile):selected;
 return scopeContext.run({namespace},work);
}
function currentScope(){const context=scopeContext.getStore();const scope=context?context.namespace:selected;
 return scope&&scope!=="!locked"&&cloudProfileFlags(scope).needsPin?"!locked":scope;
}
export function selectProviderProfile(profile:string,locked=false){selected=locked?"!locked":accountScope(profile);}
export function providerNamespace(kind:string){const scope=currentScope();if(kind!=="stremio"||!scope)return "providers";if(scope==="!locked")throw Error("Abre tu perfil con su PIN.");return `providers:${scope}`;}
export async function storedProviders(){const scope=currentScope();const local=await list<ProviderConfig>("providers");if(!scope)return local;return [...local.filter(row=>row.kind!=="stremio"),...(scope==="!locked"?[]:await list<ProviderConfig>(`providers:${scope}`))];}
export async function accountProviderAction(input:{profile:string;operation:string;importLegacy?:boolean;expected?:ProviderMap;providers?:ProviderMap}){
 const profile=input.profile;if(!cloudProfileFlags(profile).cloud)throw Error("Abre un perfil sincronizado.");requireProfile(profile);
 const namespace=`providers:${profile}`;
 const row=()=>providerMap(db().prepare("SELECT data FROM documents WHERE namespace=?").all(namespace).map(item=>JSON.parse(String(item.data))));
 const baseline=()=>{const value=db().prepare("SELECT data FROM documents WHERE namespace='provider-sync-base' AND id=?").get(profile);return value?JSON.parse(String(value.data)) as ProviderMap:{};};
 if(input.operation==="read"){
  if(input.importLegacy&&!Object.keys(row()).length&&!Object.keys(baseline()).length&&!db().prepare("SELECT 1 FROM documents WHERE namespace='provider-sync-meta' AND id='legacy-owner'").get()){
   const legacy=providerMap(await list<ProviderConfig>("providers"));
   for(const item of Object.values(legacy))await put(namespace,item.id,item);
   if(Object.keys(legacy).length)await put("provider-sync-meta","legacy-owner",{profile});
  }
  return {current:row(),baseline:baseline()};
 }
 if(input.operation!=="apply"||!input.expected||!input.providers)throw Error("Operación de fuentes inválida.");
 if(!sameProviderMap(row(),input.expected))return {applied:false};
 const clean=providerMap(Object.values(input.providers) as ProviderConfig[]);
 if(!sameProviderMap(clean,input.providers))throw Error("Configuración remota inválida.");
 db().exec("BEGIN IMMEDIATE");try{
  const deleteRow=db().prepare("DELETE FROM documents WHERE namespace=? AND id=?");
  const save=db().prepare("INSERT INTO documents(namespace,id,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(namespace,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at");
  for(const id of Object.keys(row()))if(!clean[id])deleteRow.run(namespace,id);
  for(const item of Object.values(clean))save.run(namespace,item.id,JSON.stringify(item),Date.now());
  save.run("provider-sync-base",profile,JSON.stringify(clean),Date.now());db().exec("COMMIT");
 }catch(error){db().exec("ROLLBACK");throw error;}
 return {applied:true};
}
