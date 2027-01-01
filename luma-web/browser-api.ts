import {pendingExternalProgress,acknowledgeExternalProgress} from "./external-session";
import {mediaKey,type Media,type Profile,type Progress,type WatchNote} from "@/lib/types";
import {subtitleVtt} from "@/lib/subtitles";
import {browserCatalog} from "./browser-catalog";
import {browserSources,httpsUrl,libraryProvider} from "./browser-sources";
import {mergeWebProviders,webProviderDefaults,type WebProvider} from "./stremio-settings";
import {nuveRecommendations} from "@/lib/stremio-presets";
import {browserFamily,type DocumentKind} from "./browser-family";
import {readDeviceRecord,writeDeviceRecord} from "@/lib/luma/device-vault";
import {providerMap,sameProviderMap,type ProviderMap} from "@/lib/luma/provider-sync";

type RecordSet = { progress:Record<string,Progress>;watchlist:Record<string,Media>;watchnotes:Record<string,WatchNote> };
type Store = { profiles:Profile[]; data:Record<string,RecordSet>; providers:WebProvider[]; hiddenProviders?:string[]; library:Media[]; seen:boolean; nuvePriorityVersion?:number };
const storageKey="luma:web:library:v1";
const defaultProfile={id:"default",name:"Mi perfil",color:"#767680"};
const emptyRecords=():RecordSet=>({progress:{},watchlist:{},watchnotes:{}});
function load():Store {
  try {
    const raw=localStorage.getItem(storageKey);
    if(raw){
      const data=JSON.parse(raw) as Store;
      const merged={...data,providers:mergeWebProviders(data.providers).filter(item=>!data.hiddenProviders?.includes(item.id))};
      if(!data.nuvePriorityVersion){
        merged.providers=merged.providers.map(provider=>{
          const preferred=nuveRecommendations.find(item=>item.name===provider.name&&provider.builtin);
          return preferred&&provider.priority===(provider.name.includes("Deluxe")?5:6)?{...provider,priority:preferred.priority}:provider;
        });
        merged.nuvePriorityVersion=1;
        try{localStorage.setItem(storageKey,JSON.stringify(merged));}catch{}
      }
      return merged;
    }
  } catch {}
  return {profiles:[defaultProfile],data:{},providers:webProviderDefaults,library:[],seen:false,nuvePriorityVersion:1};
}

export function installBrowserApi() {
  const externalFetch=window.fetch.bind(window);
  const catalog=browserCatalog(externalFetch), sources=browserSources(externalFetch), family=browserFamily(externalFetch);
  let cachedStore:Store|undefined;
  window.addEventListener("storage",event=>{if(event.key===storageKey||event.key===null)cachedStore=undefined;});
  const currentStore=()=>cachedStore??=load();
  const commit=(data:Store)=>{
    try{localStorage.setItem(storageKey,JSON.stringify(data));cachedStore=data;}
    catch(error){cachedStore=undefined;throw error;}
  };
  let scope="", scoped:{rows:WebProvider[];baseline:ProviderMap}={rows:[],baseline:{}};
  const scopeKey=(id:string)=>"luma:provider-account:"+id;
  async function selectProviderScope(profile:Profile){
    const next=profile.needsPin?"!locked":family.isCloud(profile.id)?profile.id:"";
    if(scope===next)return;
    scope=next;scoped={rows:[],baseline:{}};
    if(next&&next!=="!locked"){
      const saved=await readDeviceRecord<typeof scoped>(scopeKey(next)).catch(()=>undefined);
      if(scope===next&&saved)scoped=saved;
    }
  }
  const providersFor=(store:Store)=>scope?mergeWebProviders([...store.providers.filter(row=>row.kind!=="stremio"),...scoped.rows]):store.providers;
  async function saveProvider(store:Store,item:WebProvider){
    if(scope&&item.kind==="stremio"){
      if(scope==="!locked")throw Error("Abre tu perfil.");
      scoped.rows=[...scoped.rows.filter(row=>row.id!==item.id),item];await writeDeviceRecord(scopeKey(scope),scoped);
    }else{store.providers=[...store.providers.filter(row=>row.id!==item.id),item];commit(store);}
  }
  async function providerAccount(body:any,store:Store){
    if(scope!==body.profile||family.mediaSession()?.profile!==body.profile)throw Error("Abre tu perfil con su PIN.");
    if(body.operation==="read"){
      if(body.importLegacy&&!scoped.rows.length&&!Object.keys(scoped.baseline).length&&!await readDeviceRecord("luma:provider-legacy-owner")){
        const defaults=new Map(webProviderDefaults.map(row=>[row.id,row.url]));
        const imported=store.providers.filter(row=>row.kind==="stremio"&&row.url&&defaults.get(row.id)!==row.url);
        if(imported.length){scoped.rows=imported;await writeDeviceRecord(scopeKey(scope),scoped);await writeDeviceRecord("luma:provider-legacy-owner",scope);}
      }
      return {current:providerMap(scoped.rows),baseline:scoped.baseline};
    }
    if(body.operation!=="apply"||!body.expected||!body.providers)throw Error("Operación inválida");
    if(!sameProviderMap(providerMap(scoped.rows),body.expected))return {applied:false};
    const clean=providerMap(Object.values(body.providers) as WebProvider[]);
    if(!sameProviderMap(clean,body.providers))throw Error("Configuración remota inválida");
    scoped={rows:Object.values(clean) as WebProvider[],baseline:clean};await writeDeviceRecord(scopeKey(scope),scoped);return {applied:true};
  }
  const records=(data:Store,id:string)=>family.isCloud(id)?family.records(id):data.data[id]??=emptyRecords();
  const error=(message:string,status=400)=>Response.json({error:message},{status});
  const ok=()=>Response.json({ok:true});
  const change=(store:Store,id:string,kind:DocumentKind,key:string,value:Progress|Media|WatchNote|null)=>{
    const doc=records(store,id)[kind] as Record<string,unknown>;
    if(value===null)delete doc[key];
    else doc[key]=value;
    if(family.isCloud(id))family.queue(id,kind,key,value);
    else commit(store);
  };
  window.fetch=async (input, init)=>{
    const url=new URL(input instanceof Request?input.url:String(input),location.href);
    if(url.origin!==location.origin||!url.pathname.startsWith("/api/"))return externalFetch(input,init);
    const request=new Request(input,init),{signal}=request;
    if(signal.aborted)throw signal.reason;
    const [action,part,index]=url.pathname.slice(5).split("/");
    const params=url.searchParams,type=(action==="discovery"||action==="catalog"?params.get("type"):part)==="tv"?"tv":"movie";
    const page=Math.min(500,Math.max(1,Number(params.get("page"))||1));
    if(["state","family","profile","progress","watchlist","watchnote"].includes(action))await family.ready;
    if(signal.aborted)throw signal.reason;
    let store=currentStore();
    const roster=()=>family.profiles(store.profiles);
    try{
      if(request.method==="GET"){
        switch(action){
          case "state": {
            const publicLibrary=await catalog.library().catch(()=>[]);
            const profiles=roster();
            const profile=profiles.find(item=>item.id===params.get("profile"))||profiles[0];
            await selectProviderScope(profile);
            const items=profile.needsPin?emptyRecords():records(store,profile.id);
            const returned=!profile.needsPin?pendingExternalProgress(profile.id):undefined;
            if(returned){
              try{
                const previous=items.progress[returned.key];
                if(!previous||Date.parse(previous.updatedAt)<Date.parse(returned.updatedAt))change(store,profile.id,"progress",returned.key,returned);
                acknowledgeExternalProgress(profile.id,returned);
              }catch{/* Keep the callback until the profile can be synchronized. */}
            }
            return Response.json({profiles,profileId:profile.id,needsPin:!!profile.needsPin,
              setupPending:!store.seen,familyLinked:family.connected(),familyVersion:family.version(),
              providers:providersFor(store),library:[...store.library,...publicLibrary],
              progress:Object.values(items.progress),watchlist:Object.values(items.watchlist),watchnotes:Object.values(items.watchnotes)});
          }
          case "status": return Response.json({tmdb:false,tvdbConfigured:false,region:"MX"});
          case "search": {
            const result=await catalog.search(params.get("q")||"",page,signal,params.get("match")==="title");
            return Response.json({...result,items:result.items.map(media=>({media,originalTitle:media.originalTitle,checked:false,services:[]}))});
          }
          case "discovery": return Response.json(await catalog.discovery(type,page,params.get("facet")||"",signal,params.get("region")==="MX"));
          case "catalog": return Response.json(await catalog.platform(params.get("platform")||"",type,page,params.get("facet")||"",params.get("q")||"",signal));
          case "detail": {
            const local=store.library.find(item=>item.id===Number(index)&&item.type===type);
            return Response.json(local||await catalog.detail(type,Number(index),params,signal));
          }
          case "season": return Response.json(await catalog.season(Number(part),Number(index),params,signal));
          case "title-logo": return Response.json(await catalog.logo(type,Number(index),params,signal));
          case "recommendations": return Response.json({items:await catalog.related(type,Number(index),params,signal)});
          case "opensubtitles": return Response.json({items:[]});
          case "web-subtitle-tracks": {
            const subtitleArgs=[params.get("imdb")||"",params.get("season"),params.get("episode"),providersFor(store),signal] as const;
            if(!request.headers.get("accept")?.includes("application/x-ndjson"))
              return Response.json({items:await sources.subtitles(...subtitleArgs)});
            const encoder=new TextEncoder();
            let closed=false;
            const body=new ReadableStream({
              start(controller){
                const send=(message:object)=>{
                  if(!closed&&!signal.aborted)controller.enqueue(encoder.encode(JSON.stringify(message)+"\n"));
                };
                void sources.subtitles(...subtitleArgs,items=>send({items})).catch(error=>{
                  send({error:error.message});
                }).finally(()=>{if(!closed)controller.close();});
              },
              cancel(){closed=true;},
            });
            return new Response(body,{headers:{"Content-Type":"application/x-ndjson"}});
          }
          case "plex-library": return Response.json({connected:false});
          case "provider-health": return Response.json({health:[],metrics:[]});
          default:return error("Esta función requiere Luma instalado en Android o PC.",404);
        }
      }
      if(request.method==="DELETE"){
        const id=params.get("profile")||"default";
        if(action==="progress"){
          const key=params.get("key"),series=Number(params.get("series"));
          for(const [storedKey,item] of Object.entries(records(store,id).progress))
            if(series?item.media.type==="tv"&&item.media.id===series:item.key===key)
              change(store,id,"progress",storedKey,null);
        } else if(action==="profile"){
          if(family.isCloud(part))return error("Puedes editar el perfil sincronizado desde tu grupo.");
          if(store.profiles.length<2)return error("Conserva al menos un perfil local.");
          const key=decodeURIComponent(part);
          store.profiles=store.profiles.filter(item=>item.id!==key);delete store.data[key];commit(store);
        } else if(action==="provider"){
          const configured=providersFor(store).find(row=>row.id===part);
          if(scope&&configured?.kind==="stremio"){if(configured.builtin)await saveProvider(store,{...configured,enabled:false});else {scoped.rows=scoped.rows.filter(row=>row.id!==part);await writeDeviceRecord(scopeKey(scope),scoped);}return ok();}
          if(part===libraryProvider.id)store.providers=store.providers.map(item=>item.id===part?{...item,enabled:false}:item);
          else {
            store.providers=store.providers.filter(item=>item.id!==part);
            if(webProviderDefaults.some(item=>item.id===part))
              store.hiddenProviders=[...new Set([...(store.hiddenProviders??[]),part])];
          }
          commit(store);
        } else return error("Operación no disponible.",404);
        return ok();
      }
      if(request.method!=="POST")return error("Método no disponible.",405);
      const body=await request.json();
      store=currentStore();
      switch(action){
        case "family": return Response.json(await family.request(body,store.profiles,signal));
        case "provider-account":return Response.json(await providerAccount(body,store));
        case "resolve": {
          if(!request.headers.get("accept")?.includes("application/x-ndjson"))
            return Response.json(await sources.resolve(body,signal,family.mediaSession(),providersFor(store)));
          const encoder=new TextEncoder();
          let cancelled=false;
          const stream=new ReadableStream({
            start(controller){
              const send=(update:unknown)=>{
                if(!cancelled&&!signal.aborted)controller.enqueue(encoder.encode(JSON.stringify(update)+"\n"));
              };
              void sources.resolve(body,signal,family.mediaSession(),providersFor(store),early=>send({sources:early,errors:[],done:false}))
                .then(send).catch(error=>send({error:error.message,done:true})).finally(()=>{if(!cancelled)controller.close();});
            },
            cancel(){cancelled=true;},
          });
          return new Response(stream,{headers:{"Content-Type":"application/x-ndjson"}});
        }
        case "profile": {
          const {id,name,color,avatar}=body as Profile;
          if(!/^[\w-]{1,80}$/.test(id)||!name?.trim()||name.length>40||!/^#[a-f0-9]{6}$/i.test(color))return error("Revisa el nombre y color.");
          const profile={id,name:name.trim(),color,avatar};
          if(family.isCloud(id))await family.edit(profile,signal);
          else {
            store.profiles=[...store.profiles.filter(item=>item.id!==id),profile];commit(store);
          }
          return ok();
        }
        case "watchlist": change(store,body.profile,"watchlist",mediaKey(body.media),body.remove?null:body.media);return ok();
        case "watchnote": {
          const {profile,...entry}=body;
          change(store,profile,"watchnotes",entry.key,entry.note||entry.rating!==null?entry:null);
          return ok();
        }
        case "progress": {
          await family.ready;
          const {profile,...entry}=body;
          if(Number.isFinite(entry.seconds)&&entry.duration>0){
            const key=entry.key;
            change(store,profile,"progress",key,entry);
          }
          return ok();
        }
        case "setup-guide": store.seen=true;commit(store);return ok();
        case "refresh": catalog.clear();return ok();
        case "library": {
          if(body.authorized!==true||!body.title||!httpsUrl(body.url))return error("Escribe un título y un enlace HTTPS autorizado.");
          const matching=store.providers.find(item=>item.kind==="direct"&&item.url===body.url);
          if(matching)return ok();
          // Separate local videos from Cinemeta and TMDB identifiers.
          const id=9_000_000_000_000+Date.now();
          const item:Media={id,type:"movie",title:String(body.title).slice(0,180),overview:"",poster:"",backdrop:"",year:"",rating:0,platform:body.platform};
          store.library.push(item);
          store.providers.push({id:crypto.randomUUID(),name:item.title,kind:"direct",url:body.url,
            enabled:true,priority:8,mediaKey:mediaKey(item),subtitles:httpsUrl(body.subtitle)?[{url:body.subtitle,lang:"es",label:"Español"}]:undefined});
          commit(store);return ok();
        }
        case "addon": {
          const config=providersFor(store).find(item=>item.enabled&&item.id===body.provider&&item.kind==="stremio");
          if(!config)return error("Complemento no disponible.");
          return Response.json(await sources.addon(config,body.resource,body.type,body.id,signal,body.extra));
        }
        case "provider": case "provider-url": {
          const old=providersFor(store).find(item=>item.id===body.id);
          const item={...old,...body} as WebProvider;
          if(item.addonPlatform==="nuvio"||!["stremio","direct"].includes(item.kind))
            return error("Usa un complemento Stremio o un enlace de video HTTPS.");
          if(item.kind==="stremio"){
            const {manifest:_,...validated}=await sources.inspect(item.url,signal);
            store=currentStore();
            const existing=providersFor(store).find(config=>config.kind==="stremio"&&config.url===validated.url&&config.id!==item.id);
            if(old&&existing)return error(`Ese complemento ya aparece como ${existing.name}.`);
            Object.assign(item,validated,{addonPlatform:"stremio",enabled:true});
            const preset=old??existing??webProviderDefaults.find(config=>config.url===item.url);
            if(preset){
              Object.assign(item,{id:preset.id,name:preset.name,builtin:preset.builtin,priority:preset.priority,
                configureUrl:preset.configureUrl,setupNote:undefined});
              store.hiddenProviders=store.hiddenProviders?.filter(id=>id!==preset.id);
            }
          } else {
            item.url=httpsUrl(item.url)?.href||"";
            if(!item.url||!item.name||!item.mediaKey)return error("Escribe un enlace HTTPS, el nombre y la clave del título.");
          }
          await saveProvider(store,item);return ok();
        }
        case "provider-toggle": case "provider-priority": {
          let item=providersFor(store).find(config=>config.id===body.id);
          if(!item)return error("No se encontró el conector.");
          if(action==="provider-toggle"){
            if(body.enabled&&item.kind==="stremio"){
              const checkedUrl=item.url;
              const {manifest:_,name:__,...validated}=await sources.inspect(checkedUrl,signal);
              store=currentStore();
              item=providersFor(store).find(config=>config.id===body.id);
              if(!item||item.url!==checkedUrl)return error("La fuente cambió mientras se comprobaba.");
              Object.assign(item,validated);
            }
            item.enabled=!!body.enabled;
          }
          else item.priority=Math.max(0,Math.min(10,Number(body.priority)||0));
          await saveProvider(store,item);return ok();
        }
        case "subtitles": {
          const address=httpsUrl(body.url);
          if(!address)return error("El subtítulo debe tener un enlace HTTPS.");
          const response=await externalFetch(address,{signal,credentials:"omit"});
          if(!response.ok)return error("No se pudo descargar el subtítulo.");
          const text=await response.text();
          if(text.length>2000000)return error("El archivo de subtítulos es demasiado grande.");
          return new Response(subtitleVtt(text),{headers:{"Content-Type":"text/vtt; charset=utf-8"}});
        }
        default:return error("Esta función requiere Luma instalado en Android o PC.",404);
      }
    }catch(cause){
      if(signal.aborted)throw signal.reason;
      return error(cause instanceof Error?cause.message:"No se pudo completar la operación.");
    }
  };
}
