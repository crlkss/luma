import { getProviders, defaultProviders } from "@/lib/default-providers";
import { libraryId } from "@/lib/open-media";
import { secret } from "@/lib/runtime-env";
import {readLimitedJson} from "@/lib/luma/request-body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db,providerHealth,list, put, remove, ready, invalidateCache, deleteProfile, deleteProgress, deleteSeriesProgress } from "@/lib/db";
import {homeDiscoveryCategories,searchGenreCategories} from "@/lib/home-discovery";
import { catalog, detail, discoverCatalog, tmdb, searchCatalog, titleLogo, relatedTitles, seasonMetadata } from "@/lib/tmdb";
import { localRequest, httpUrl, providerJson } from "@/lib/security";
import { resolveSources } from "@/lib/providers";
import {forgetPlex, plexConnection, savePlex} from "@/lib/plex";
import {diagnosticOperation,webDiagnostic} from "@/lib/web-diagnostics";
import { Platform, ProviderConfig } from "@/lib/types";
import { addonResource, parseManifestUrl, validateManifest } from "@/lib/stremio";
import {describeAddonManifest, nuvioManifestUrl, nuvioRepositories} from "@/lib/luma/addon-manifest";
import {cineHackExternal,isCineHackManifest} from "@/lib/cinehack";
import { randomUUID } from "node:crypto";
import { ownsBackend } from "@/lib/luma/desktop-control";
import {accountProviderAction,providerNamespace,withProviderScope} from "@/lib/provider-accounts";
import { cloudAction, cloudProfileFlags, requireProfile, updateCloudProfile } from "@/lib/profile-cloud";
import { ConfiguredProvider, kindOf, normalizeAddonStream } from "@/lib/providers";
export const runtime = "nodejs";
const platform = z.enum(["netflix", "disney", "prime", "hbo", "paramount"]);
const catalogId = z.coerce.number().int().positive().max(1_000_000_000_001);
const imdbId = z.string().regex(/^tt\d{7,10}$/).optional();
const provider = z.object({
  id: z.string().uuid(),
  name: z.string().trim().max(80),
  kind: z.enum(["stremio", "direct", "prowlarr", "catalog-http", "realdebrid", "alldebrid"]),
  addonPlatform: z.enum(["nuvio","stremio"]).optional(),
  enabled: z.boolean(),
  url: z.string().max(3000),
  priority: z.number().int().min(0).max(10),
  mediaKey: z.string().max(100).optional(),
});
const media = z.object({
  id: z.number(),
  type: z.enum(["movie", "tv"]),
  title: z.string().max(300),
  overview: z.string().max(10000),
  poster: z.string(),
  backdrop: z.string(),
  year: z.string(),
  rating: z.number(),
  platform: platform.optional(),
  imdb: imdbId,
});
async function handle(req: NextRequest) {
  try {
    localRequest(req);
    const parts = req.nextUrl.pathname.slice(5).split("/");
    const p = req.nextUrl.searchParams;
    const action = parts[0];
    if(req.method==="POST"&&action==="renew-http"){
      if(!ownsBackend(req))return NextResponse.json({error:"Acceso local no autorizado"},{status:403});
      if(Number(req.headers.get("content-length")||0)>4096)
        return NextResponse.json({error:"Solicitud demasiado grande"},{status:413});
      const value=z.object({
        providerId:z.string().regex(/^[a-z0-9_.:-]{1,90}$/i),
        mediaKey:z.string().regex(/^(?:movie|tv):[0-9]+(?::[0-9]+:[0-9]+)?$/),
        resourceId:z.string().min(1).max(200).regex(/^[^\r\n]+$/),
      }).parse(await readLimitedJson(req,4096));
      const config=(await getProviders()).find(item=>item.enabled&&item.kind==="catalog-http"&&item.id===value.providerId);
      if(!config)return NextResponse.json({error:"Renovación no disponible"},{status:404});
      const source=await new ConfiguredProvider(config).renew(value.mediaKey,value.resourceId,
        AbortSignal.any([req.signal,AbortSignal.timeout(6000)]));
      if(!source)return NextResponse.json({error:"Recurso exacto no disponible"},{status:404});
      return NextResponse.json(source,{headers:{"Cache-Control":"no-store"}});
    }
    if (req.method === "GET") {
      if (action === "nuvio-manifest") {
        const entry=nuvioRepositories.find(item=>item.id===parts[1]);
        if(!entry)throw new Error("No encontramos ese repositorio.");
        const address=nuvioManifestUrl(entry.repository);
        return describeAddonManifest(await providerJson(address,req.signal,new URL(address).origin));
      }
      if (action === "plex-library") return {connected:!!plexConnection()};
      if (action === "provider-health") return providerHealth()?.snapshot()??{health:[],metrics:[]};
      if (action === "title-logo") {
        const type=z.enum(["tv","movie"]).parse(parts[1]);
        const id=catalogId.parse(parts[2]);
        return NextResponse.json({logo:await titleLogo(type,id)},
          {headers:{"Cache-Control":"private,max-age=21600"}});
      }

      if (action === "search") {
        const query=z.string().trim().min(2).max(150).parse(p.get("q"));
        const page=z.coerce.number().int().min(1).max(500).parse(p.get("page")||1);
        return searchCatalog(query,page,secret("WATCH_REGION")||"MX",p.get("match")==="title");
      }
      if(action==="recommendations"){
        const type=z.enum(["tv","movie"]).parse(parts[1]);
        const id=catalogId.parse(parts[2]);
        return NextResponse.json({items:await relatedTitles(type,id)},{headers:{"Cache-Control":"private,max-age=3600"}});
      }
      if(action==="discovery"){
        const type=z.enum(["tv","movie"]).parse(p.get("type"));
        const page=z.coerce.number().int().min(1).max(500).parse(p.get("page")||1);
        const facet=p.get("facet")||"";
        if(facet&&![...homeDiscoveryCategories,...searchGenreCategories].some(category=>category.type===type&&category.facet===facet))
          throw new Error("Categoría de catálogo inválida.");
        return discoverCatalog(type,page,facet,p.get("region")==="MX");
      }
      if (action === "catalog") {
        const plat = platform.parse(p.get("platform"));
        const type = z.enum(["tv", "movie"]).parse(p.get("type") || "tv");
        return catalog(
          plat as Platform,
          type,
          z.coerce
            .number()
            .int()
            .min(1)
            .max(500)
            .parse(p.get("page") || 1),
          secret("WATCH_REGION") || "MX",
          z
            .string()
            .max(80)
            .parse(p.get("facet") || "Inicio"),
          z
            .string()
            .max(150)
            .parse(p.get("q") || ""),
        );
      }
      if (action === "detail") {
        const start=performance.now();
        try{return await detail(
          z.enum(["tv", "movie"]).parse(parts[1]),
          catalogId.parse(parts[2]),
          imdbId.parse(p.get("imdb")??undefined),
          z.string().trim().max(300).optional().parse(p.get("title")??undefined),
        );}finally{webDiagnostic("title-metadata",{operationId:diagnosticOperation(req),ms:Math.round(performance.now()-start)});}
      }
      if (action === "season") {
        return seasonMetadata(
          catalogId.parse(parts[1]),
          z.coerce.number().int().min(0).parse(parts[2]),
          imdbId.parse(p.get("imdb")??undefined),
          z.string().trim().max(300).optional().parse(p.get("title")??undefined),
        );
      }

    }
    if (req.method === "POST") {
      const body = await readLimitedJson(req);
      if (action === "setup-guide") {
        await put("setup-guide","welcome",{seen:true});
        return {ok:true};
      }
      if (action === "family") {
        const value = z.object({ action: z.enum(["status","create","join","refresh","share","add","unlock","pin","claim","login","party-create","party-list","party-state","party-invite","party-accept","party-dismiss","party-leave","party-end","party-room-join","party-room-beat","party-room-state","party-room-send","party-room-leave","party-room-react","social-list","social-directory","social-direct","social-create","social-invite","social-accept","social-leave","social-chat","social-send","social-react","profile-card-get","profile-card-avatar","profile-card-banner","profile-review-add","profile-review-remove","community","cast","providers-sync"]) }).passthrough().parse(body);
        return cloudAction(value);
      }
      if (action === "addon") {
        const v = z
          .object({
            provider: z.string(),
            resource: z.enum([
              "manifest",
              "catalog",
              "meta",
              "stream",
              "subtitles",
            ]),
            type: z.string().max(50),
            id: z.string().max(300),
            extra: z.record(z.string(), z.string()).optional(),
          })
          .parse(body);
        const c = (await getProviders()).find(
          (c) => c.id === v.provider && c.kind === "stremio" && c.enabled,
        );
        if (!c) throw new Error("Complemento no disponible");
        if (v.resource === "manifest") return providerJson(c.url,req.signal,new URL(c.url).origin);
        const result = await addonResource(
          c,
          v.resource,
          v.type,
          v.id,
          v.extra,
        );
        if (v.resource !== "stream") return result;
        const streams=Array.isArray(result.streams)?result.streams.slice(0,100):[];
        return {
          sources:streams.flatMap((stream:any,i:number)=>normalizeAddonStream(stream,c,i)),
          externalOnly:isCineHackManifest(c.url)&&streams.some((stream:any)=>stream&&cineHackExternal(stream)),
        };
      }
      if (action === "resolve") {
        const query = z
            .object({
              key: z.string().max(100),
              type: z.enum(["tv", "movie"]),
              imdb: z
                .string()
                .regex(/^tt\d+$/)
                .optional(),
              tmdbId:z.number().int().positive().max(1_000_000_000).optional(),
              season: z.number().int().min(0).optional(),
              episode: z.number().int().positive().optional(),
              maxQuality: z.number().int().min(360).max(4320).optional(),
              title: z.string().max(300).optional(),
              year:z.number().int().min(1800).max(2100).optional(),
              alternateTitles:z.array(z.string().max(300)).max(8).optional(),
              absolute:z.number().int().positive().optional(),
              preferredLanguage: z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,3})?$/i).optional(),
                purpose:z.literal("download").optional(),
            })
            .parse(body);
        const operation={...query,operationId:diagnosticOperation(req),localOrigin:new URL(req.url).origin};
        if(req.headers.get("accept")?.includes("application/x-ndjson")){
          const encoder=new TextEncoder();let cancelled=false;const cancel=new AbortController();
          const signal=AbortSignal.any([req.signal,cancel.signal]);
          const stream=new ReadableStream({start(controller){
            const send=(value:unknown)=>{if(!cancelled)controller.enqueue(encoder.encode(JSON.stringify(value)+"\n"));};
            void resolveSources(operation,result=>send({...result,done:false}),signal).then(result=>{send({...result,done:true});if(!cancelled)controller.close();}).catch(error=>{send({error:error.message,done:true});if(!cancelled)controller.close();});
          },cancel(){cancelled=true;cancel.abort();}});
          return new NextResponse(stream,{headers:{"Content-Type":"application/x-ndjson","Cache-Control":"no-store"}});
        }
        return resolveSources(operation,undefined,req.signal);
      }
      if(action==="provider-account")return accountProviderAction(body);
      if (action === "provider-toggle") {
        const v = z
          .object({ id: z.string(), enabled: z.boolean() })
          .parse(body);
        const c = (await getProviders()).find(
          (c) => c.id === v.id,
        );
        if (!c) throw new Error("Conector no encontrado");
        if(v.enabled && !c.url && c.id!==libraryId) throw new Error(c.setupNote || "Configura la URL del proveedor");
        await put(providerNamespace(c.kind), c.id, { ...c, enabled: v.enabled });
        return { ok: true };
      }
      if(action === "provider-priority") {
        const {id,priority}=z.object({id:z.string().uuid(),priority:z.number().int().min(0).max(10)}).parse(body);
        const connector=(await getProviders()).find(item=>item.id===id);
        if(!connector)throw new Error("Conector no encontrado");
        await put(providerNamespace(connector.kind),id,{...connector,priority});
        return {ok:true};
      }
      if(action === "provider-url") {
        const v=z.object({id:z.string(),url:z.string().max(3000)}).parse(body);
        const providers=await getProviders();
        const c=providers.find(c=>c.id===v.id&&c.kind==="stremio");
        if(!c)throw new Error("Conector no encontrado");
        const url=parseManifestUrl(v.url);
        if(providers.some(item=>item.id!==c.id&&item.url===url.href))
          throw new Error("Ese conector ya está instalado.");
        const addonPlatform=/^nuvio:\/\//i.test(v.url.trim())?"nuvio":c.addonPlatform;
        if(addonPlatform==="nuvio"&&url.protocol!=="https:")throw new Error("Usa un enlace HTTPS de Nuvio.");
        validateManifest(await providerJson(url.href,req.signal,url.origin),addonPlatform==="nuvio");
        await put(providerNamespace(c.kind),c.id,{...c,addonPlatform,url:url.href,enabled:true,setupNote:undefined});
        return {ok:true};
      }
      if (action === "provider") {
        const c = provider.parse(body);
        const url = c.kind === "stremio" ? parseManifestUrl(c.url) : httpUrl(c.url);
        const href=c.kind==="stremio"?url.href:c.url;
        const existing = (await getProviders()).find(x=>x.url===href && x.id!==c.id);
        if(existing) throw new Error("Ese conector ya está instalado; puedes activarlo en la lista");
        if (c.kind === "stremio") {
          if(/^nuvio:\/\//i.test(c.url.trim()))c.addonPlatform="nuvio";
          if(c.addonPlatform==="nuvio"&&url.protocol!=="https:")throw new Error("Usa un enlace HTTPS de Nuvio.");
          const addon=validateManifest(await providerJson(href,req.signal,url.origin),c.addonPlatform==="nuvio");
          c.name ||= addon.name || (c.addonPlatform==="nuvio"?"Complemento Nuvio":"Complemento Stremio");
          c.url=href;
        } else {
          if(!c.name)throw new Error("Escribe el nombre del conector.");
          if(!["prowlarr","catalog-http"].includes(c.kind)&&!c.mediaKey)
            throw new Error("Asocia la fuente a una clave de título");
        }
        await put(providerNamespace(c.kind), c.id, c);
        return { ok: true };
      }
      if (action === "profile") {
        const v = z
          .object({
            id: z.string().regex(/^[a-z0-9_-]{1,80}$/i),
            name: z.string().trim().min(1).max(40),
            avatar: z.string().max(180000).regex(/^data:image\/(?:webp|png);base64,[a-z0-9+/]+={0,2}$/i).optional(),
            color: z.string().regex(/^#[0-9a-f]{6}$/i),
          })
          .parse(body);
        if (cloudProfileFlags(v.id).cloud) await updateCloudProfile(v.id, v);
        else {
          requireProfile(v.id);
          await put("profiles", v.id, v);
        }
        return { ok: true };
      }
      if (action === "watchlist") {
        const v = z
          .object({
            profile: z.string().max(80),
            media,
            remove: z.boolean().optional(),
          })
          .parse(body);
        const key = `${v.media.type}:${v.media.id}`;
        requireProfile(v.profile);
        if (v.remove) await remove(`watchlist:${v.profile}`, key);
        else await put(`watchlist:${v.profile}`, key, v.media);
        return { ok: true };
      }
      if (action === "watchnote") {
        const {profile,...entry}=z.object({
          profile:z.string().min(1).max(80),key:z.string().regex(/^(movie|tv):[0-9]{1,16}$/),
          note:z.string().trim().max(2000),rating:z.number().min(.5).max(10).multipleOf(.5).nullable(),
        }).parse(body);
        requireProfile(profile);
        if(entry.note||entry.rating!==null)await put(`watchnotes:${profile}`,entry.key,entry);
        else await remove(`watchnotes:${profile}`,entry.key);
        return {ok:true};
      }
      if (action === "plex-library") {
        if (body.disconnect === true) await forgetPlex();
        else {
          const values=z.object({server:z.string().trim().min(1).max(300),token:z.string().trim().min(8).max(128)}).parse(body);
          await savePlex(values.server,values.token);
        }
        return {connected:!!plexConnection()};
      }
      if (action === "progress") {
        const language = z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i);
        const v = z
          .object({
            profile: z.string().max(80),
            key: z.string().regex(/^(movie|tv):\d+(?::\d+:\d+)?$/),
            platform: platform.optional(),
            seconds: z.number().min(0).finite(),
            duration: z.number().positive().finite(),
            updatedAt: z.string().datetime({offset:true}).optional(),
            media,
            playback: z.object({
              transport:z.enum(["http","hls","dash","torrent"]),
              width:z.number().int().min(1).max(16384), height:z.number().int().min(1).max(16384),
              codec:z.string().regex(/^[a-z0-9_.-]{1,32}$/i).optional(),
              audio:z.array(language).max(16), subtitles:z.array(language).max(16),
            }).optional(),
          })
          .parse(body);
        requireProfile(v.profile);
        const namespace=`progress:${v.profile}`, id=v.key;
        const prior=v.playback ? undefined : db().prepare(`SELECT json_extract(data,'$.playback') AS facts
          FROM documents WHERE namespace=? AND json_extract(data,'$.key')=? ORDER BY updated_at DESC LIMIT 1`).get(namespace,v.key);
        // Older builds split a profile's history by platform. Collapse those
        // rows to the canonical media key so every device resumes the same spot.
        db().prepare("DELETE FROM documents WHERE namespace=? AND json_extract(data,'$.key')=? AND id<>?")
          .run(namespace,v.key,id);
        await put(namespace, id, {
          ...v,
          playback:v.playback ?? (typeof prior?.facts==="string" ? JSON.parse(prior.facts) : undefined),
          platform: v.platform || v.media.platform,
          season: v.key.split(":")[2] ? Number(v.key.split(":")[2]) : undefined,
          episode: v.key.split(":")[3] ? Number(v.key.split(":")[3]) : undefined,
          updatedAt: v.updatedAt ?? new Date().toISOString(),
        });
        return { ok: true };
      }
      if (action === "library") {
        const v = z
          .object({
            title: z.string().min(1).max(200),
            url: z.string(),
            subtitle: z.string().optional(),
            authorized: z.literal(true),
            platform: platform.optional(),
          })
          .parse(body);
        httpUrl(v.url);
        if (v.subtitle) httpUrl(v.subtitle);
        const id = Date.now();
        const item = {
          id,
          type: "movie" as const,
          title: v.title,
          overview: "Video de tu biblioteca personal.",
          poster: "",
          backdrop: "",
          year: String(new Date().getFullYear()),
          rating: 0,
          platform: v.platform,
        };
        await put("library", String(id), item);
        await put("providers", `own-${id}`, {
          id: `own-${id}`,
          name: "Biblioteca personal",
          kind: "direct",
          enabled: true,
          url: v.url,
          priority: 10,
          mediaKey: `movie:${id}`,
          subtitles: v.subtitle
            ? [{ url: v.subtitle, lang: "es", label: "Español" }]
            : [],
        });
        return { ok: true, media: item };
      }
      if (action === "refresh") {
        await ready();
        await invalidateCache();
        return { ok: true };
      }
    }
    if (req.method === "DELETE" && action === "progress") {
      const query=z.object({
        profile:z.string().min(1).max(80),
        scope:z.enum(["library","netflix","disney","prime","hbo","paramount"]),
        series:z.coerce.number().int().positive().optional(),
        key:z.string().regex(/^(?:movie|tv):\d+(?::\d+:\d+)?$/),
      }).parse(Object.fromEntries(req.nextUrl.searchParams));
      requireProfile(query.profile);
      if(query.series)deleteSeriesProgress(query.profile,query.series);
      else deleteProgress(query.profile,query.scope,query.key);
      return {ok:true};
    }
    if (req.method === "DELETE" && action === "profile") {
      const id=z.string().regex(/^[a-z0-9_-]{1,80}$/i).parse(parts[1]);
      requireProfile(id);
      if (cloudProfileFlags(id).cloud) await updateCloudProfile(id);
      else deleteProfile(id);
      return {ok:true};
    }
    if (req.method === "DELETE" && action === "provider") {
      const builtIn=defaultProviders.find(c=>c.id===parts[1]);
      if(builtIn){const configured=(await getProviders()).find(item=>item.id===builtIn.id)||builtIn;await put(providerNamespace(builtIn.kind),builtIn.id,{...configured,enabled:false});}
      else {const configured=(await getProviders()).find(item=>item.id===parts[1]);if(configured)await remove(providerNamespace(configured.kind),parts[1]);}
      return { ok: true };
    }
    throw new Error("Operación no disponible");
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Error inesperado" },
      { status: 400 },
    );
  }
}
async function response(req: NextRequest) {
  try {
    const result = await withProviderScope(req.headers.get("x-luma-profile"),()=>handle(req));
    return result instanceof NextResponse
      ? result
      : NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Servicio no disponible" },
      { status: 503 },
    );
  }
}
export const GET = response;
export const POST = response;
export const DELETE = response;

