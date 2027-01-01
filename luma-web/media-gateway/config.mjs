import {resolve} from "node:path";
import {authorizedHeaders,sourceUrl} from "./upstream.mjs";
import {hashPattern,profilePattern} from "./protocol.mjs";
const mib=1024*1024;

export function loadConfig(raw){
  const origins=new Set((raw.origins??[]).map(value=>{
    const origin=new URL(value);
    if(origin.protocol!=="https:"||origin.origin!==value)throw new Error("Configura orígenes HTTPS exactos.");
    return origin.origin;
  }));
  if(!origins.size)throw new Error("Faltan los orígenes web de Luma.");
  const names=values=>new Set((values??[]).map(value=>{
    if(typeof value!=="string"||!/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(value))throw new Error("Configura nombres de dominio exactos.");
    return value;
  }));
  const sources=(raw.sources??[]).slice(0,32).map(group=>{
    const policy={hosts:names(group.hosts),publicHttp:names(group.publicHttp),upgradeHttp:names(group.upgradeHttp)};
    policy.httpRedirects=new Map((group.httpRedirects??[]).map(({from,to})=>[from,names(to)]));
    policy.torboxMedia=group.torboxMedia===true;
    const addon=group.manifest?sourceUrl(group.manifest,policy):undefined;
    const clientHost=group.clientManifestHost;
    if(clientHost&&(!policy.hosts.has(clientHost)||!["plus.nuvehub.app","debrid.nuvehub.app","deluxe.nuvehub.app","www.primerlatino.com"].includes(clientHost)))throw new Error("Complemento de usuario no permitido.");
    if(addon&&(addon.protocol!=="https:"||!addon.pathname.endsWith("/manifest.json")))
      throw new Error("El complemento debe tener un manifiesto HTTPS.");
    if(!/^[\p{L}\p{N} .+_-]{1,45}$/u.test(group.name??""))
      throw new Error("El proveedor necesita un nombre visible.");
    const profiles=new Set((group.profiles??[]).filter(value=>typeof value==="string"&&profilePattern.test(value)));
    if(!clientHost&&(addon||group.allProfiles!==true)&&!profiles.size)throw new Error("Asigna los perfiles autorizados de cada proveedor.");
    return {name:group.name,policy,addon,clientHost,profiles,allProfiles:!addon&&group.allProfiles===true,
      headers:authorizedHeaders(group.headers),items:group.items??{}};
  });
  if(raw.accessHash!==undefined&&(typeof raw.accessHash!=="string"||!hashPattern.test(raw.accessHash)))
    throw new Error("Código de acceso inválido.");
  return {origins,sources,workspace:resolve(raw.workspace??"./work"),
    accessHash:raw.accessHash?Buffer.from(raw.accessHash,"hex"):undefined,
    maxFileBytes:Math.max(64,Math.min(32768,Number(raw.maxFileMiB)||2048))*mib,
    maxOutputBytes:Math.max(64,Math.min(16384,Number(raw.maxOutputMiB)||2048))*mib,
    threads:Math.max(1,Math.min(2,Number(raw.threads)||2)),
    maxConversions:Math.max(1,Math.min(2,Number(raw.maxConversions)||2)),
    maxStored:Math.max(1,Math.min(3,Number(raw.maxStored)||3)),
    maxSpoolBytes:Math.max(16,Math.min(32768,Number(raw.maxSpoolMiB)||Number(raw.maxFileMiB)||2048))*mib,
    clientRemux:raw.clientRemux===true};
}
