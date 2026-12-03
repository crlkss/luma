import {createHmac} from "node:crypto";
import {db, put, remove} from "./db";
import {contract} from "./http-source.cjs";
import {plexChild, plexEditions, plexMatches, type PlexResponse} from "./luma/plex";
import {httpUrl} from "./security";
import type {ProviderLookup} from "./http-adapter";
import type {Source} from "./types";

const namespace = "plex-local";
type PlexConnection = { origin: string; token: string };

export function plexConnection(): PlexConnection|undefined {
  const row = db().prepare("SELECT data FROM documents WHERE namespace=? AND id='server'").get(namespace);
  return typeof row?.data==="string" ? JSON.parse(row.data) : undefined;
}

export function plexRequest(connection: PlexConnection, pathname: string, signal: AbortSignal, range?: string) {
  const address=new URL(pathname,connection.origin);
  if(address.origin!==connection.origin)throw new Error("Dirección fuera de la biblioteca Plex");
  return fetch(address,{signal,redirect:"error",cache:"no-store",headers:{
    Accept:address.pathname.startsWith("/library/parts/")?"*/*":"application/json", "Accept-Encoding":"identity", "X-Plex-Token":connection.token,
    "X-Plex-Client-Identifier":"LumaDesktop", "X-Plex-Product":"Luma", ...(range?{Range:range}:{}),
  }});
}

async function records(connection: PlexConnection, route: string, signal: AbortSignal): Promise<PlexResponse> {
  const response=await plexRequest(connection,route,signal);
  if (!response.ok) {await response.body?.cancel();throw new Error(`Plex respondió ${response.status}. Comprueba el acceso a la biblioteca.`);}
  const data=await response.json();
  if (!data?.MediaContainer) throw new Error("El servidor no devolvió una biblioteca Plex.");
  return data;
}

export async function savePlex(address: string, token: string) {
  const origin=httpUrl(address);
  if(origin.protocol!=="https:"||origin.pathname!=="/"||origin.search||origin.hash||!/^[a-zA-Z0-9_-]{8,128}$/.test(token))
    throw new Error("Indica la dirección HTTPS del servidor y un token de Plex válido.");
  const connection={origin:origin.origin,token};
  const report=await records(connection,"/library/sections",AbortSignal.timeout(6000));
  if(!report.MediaContainer?.Directory?.length)throw new Error("La cuenta no tiene bibliotecas Plex disponibles en este servidor.");
  await put(namespace,"server",connection);
}

export function forgetPlex() {return remove(namespace,"server");}
export function plexSignature(connection: PlexConnection, value: string) {
  return createHmac("sha256",connection.token).update(`${connection.origin}\n${value}`).digest("hex");
}

export async function plexSources(query: ProviderLookup, origin: string, parent?: AbortSignal): Promise<Source[]> {
  const connection=plexConnection();
  if(!connection||!query.title)return [];
  const timeout=AbortSignal.timeout(8500), signal=parent?AbortSignal.any([parent,timeout]):timeout;
  const titles=[...new Set([query.title,query.alternateTitles?.[0]].filter(Boolean))] as string[];
  let keys:(string|undefined)[]=[];
  for(const title of titles){
    const params=new URLSearchParams({query:title,limit:"15",includeGuids:"1",type:query.type==="tv"?"2":"1"});
    keys=plexMatches(await records(connection,`/hubs/search?${params}`,signal),query);
    if(keys.length)break;
  }
  const groups=await Promise.all(keys.filter((id):id is string=>!!id).map(async key=>{
    let id=key;
    if(query.type==="tv"){
      if(query.season===undefined||query.episode===undefined)return [];
      const season=plexChild(await records(connection,`/library/metadata/${id}/children`,signal),"season",query.season);
      if(!season)return [];
      const episode=plexChild(await records(connection,`/library/metadata/${season}/children`,signal),"episode",query.episode,query.season);
      if(!episode)return [];
      id=episode;
    }
    const detail=await records(connection,`/library/metadata/${id}`,signal);
    return plexEditions(detail,id,"Plex · Biblioteca compartida").map((edition,index): Source=>{
      const locator=new URL("/api/plex-playback",origin);
      const expires=String(Math.floor(Date.now()/3600000)+12);
      const signed=`${expires}:${edition.key}`;
      locator.search=new URLSearchParams({part:edition.key,expires,signature:plexSignature(connection,signed)}).toString();
      const url=locator.href, resourceId=`plex:${id}:${index}`;
      return {id:resourceId, url, name:edition.name, provider:"Plex", providerId:"plex-library", priority:6,
        kind:"http", quality:edition.quality, sizeBytes:edition.sizeBytes,languages:edition.languages,identityMatched:true,
        http:contract(url,"plex-library",{resourceId,allowPrivate:true,format:edition.key.split(".").at(-1)})};
    });
  }));
  return groups.flat();
}
