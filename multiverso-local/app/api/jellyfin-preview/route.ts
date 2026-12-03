import { timingSafeEqual } from "node:crypto";
import { tmdb } from "@/lib/tmdb";
import { cinemetaImdb, cinemetaTrailer } from "@/lib/cinemeta";
import { hasTmdb } from "@/lib/runtime-env";
import { localRequest } from "@/lib/security";

import {readJellyfinConfig,jellyfinRequest as request,jellyfinSignature,jellyfinId as idPattern,loadLibrary,type Item,type Jellyfin} from "@/lib/jellyfin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function previewImages(type: string, tmdbId: string, art: string) {
  if (!hasTmdb()) return [];
  const { backdrops } = await tmdb(`${type}/${tmdbId}/images`, { include_image_language: "null,es,en" });
  const files = (Array.isArray(backdrops) ? backdrops : [])
    .map((image: { file_path?: string }) => image.file_path)
    .filter((file: unknown): file is string =>
      typeof file === "string" && /^\/[\w.-]+\.(?:jpg|png|webp)$/i.test(file) && file !== art);
  return [...new Set<string>(files)].slice(0, 3).map(file => `https://image.tmdb.org/t/p/w780${file}`);
}

async function youtubeTrailer(type: "tv" | "movie", tmdbId: string, imdb: string) {
  if (Number(tmdbId) < 1_000_000_000 && hasTmdb()) {
    const data = await tmdb(`${type}/${tmdbId}/videos`, { include_video_language: "es,en,ja" }, 86400).catch(() => null);
    const videos: {site: string; official: boolean; key: string; type: string; iso_639_1: string}[] = Array.isArray(data?.results) ? data.results : [];
    const trailers = videos.filter(row => row?.site === "YouTube" && row.official === true && row.type === "Trailer" && /^[\w-]{11}$/.test(row.key));
    const selected = ["es","en","ja"].map(lang=>trailers.find(row=>row.iso_639_1===lang)).find(Boolean) ?? trailers[0];
    if (selected) return selected.key;
  }
  if (/^tt\d{7,10}$/.test(imdb)) return cinemetaTrailer(type, imdb).catch(() => undefined);
}

export async function GET(req: Request) {
  try { localRequest(req); } catch { return new Response(null, { status: 403 }); }
  try {

    const query = new URL(req.url).searchParams;
    const clip = query.get("clip");
    if (clip) {
      const server = readJellyfinConfig();
      if (!server?.user) return new Response(null, { status: 404 });
      const [id, expires, mac] = clip.split(".");
      const value = `${id}.${expires}`;
      if (!idPattern.test(id) || !/^\d{13}$/.test(expires) || Number(expires) < Date.now() || !/^[a-f0-9]{64}$/.test(mac)
          || !timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(jellyfinSignature(server, "preview", value), "hex"))) {
        return new Response(null, { status: 404 });
      }
      const range = req.headers.get("range") ?? "";
      const transcode = query.get("format") === "mp4";
      const upstream = await request(server, `Videos/${id}/stream${transcode ? ".mp4" : ""}`,
        transcode ? {
          static: "false", videoCodec: "h264", audioCodec: "aac", maxWidth: "640", maxHeight: "360",
          videoBitRate: "750000", audioBitRate: "96000", maxAudioChannels: "2",
          allowVideoStreamCopy: "false", allowAudioStreamCopy: "false", deviceId: "multiverso-cover-preview",
        } : { static: "true" }, AbortSignal.any([req.signal, AbortSignal.timeout(30_000)]),
        !transcode && /^bytes=\d*-\d*$/.test(range) ? range : undefined);
      if (!upstream.ok) {
        await upstream.body?.cancel();
        const headers = new Headers();
        const contentRange = upstream.headers.get("content-range");
        if (contentRange) headers.set("Content-Range", contentRange);
        return new Response(null, { status: upstream.status === 416 ? 416 : 502, headers });
      }
      const contentType = upstream.headers.get("content-type") ?? "";
      if (!/^video\/(mp4|webm|ogg)(?:;|$)/i.test(contentType)) {
        await upstream.body?.cancel();
        return new Response(null, { status: 415 });
      }
      const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      for (const key of ["content-type", "accept-ranges", "content-range", "content-length"]) {
        const value = upstream.headers.get(key);
        if (value) headers.set(key, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    const type = query.get("type"), tmdb = query.get("tmdb") ?? "";
    if ((type !== "movie" && type !== "tv") || !/^\d{1,12}$/.test(tmdb)) {
      return new Response(null, { status: 400 });
    }
    const videoOnly = query.get("mode") === "video";
    const imageResponse = async () => {
      const images = await previewImages(type, tmdb, query.get("art") ?? "").catch(() => []);
      return images.length ? Response.json({ images }, { headers: { "Cache-Control": "private, max-age=600" } })
        : new Response(null, { status: 204 });
    };
    if (query.get("images") === "1") return imageResponse();
    let server: Jellyfin | undefined;
    try { server = readJellyfinConfig(); } catch { /* TMDB previews remain available. */ }
    const imdb = query.get("imdb") || cinemetaImdb(Number(tmdb)) || "";
    const fallback = async () => {
      if (!videoOnly) return imageResponse();
      const youtube = await youtubeTrailer(type, tmdb, imdb);
      return youtube ? Response.json({youtube}, {headers: {"Cache-Control":"private,max-age=600"}})
        : new Response(null,{status:204});
    };
    if (!server?.user || query.get("fallback") === "public") return fallback();
    const index = await loadLibrary(server).catch(() => new Map<string, string[]>());
    const ids = [...new Set([
      ...(index.get(`${type}:${tmdb}`) ?? []),
      ...(/^tt\d{7,10}$/.test(imdb) ? index.get(`${type}:${imdb}`) ?? [] : []),
    ])];
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(6000)]);
    for (const id of ids.slice(0, 4)) {
      const upstream = await request(server, `Items/${id}/LocalTrailers`, {}, signal).catch(() => null);
      if (!upstream?.ok) { await upstream?.body?.cancel(); continue; }
      const trailers: Item[] = await upstream.json().catch(() => []);
      const trailer = trailers.find(item => idPattern.test(item.Id));
      if (trailer) {
        const value = `${trailer.Id}.${Date.now() + 2 * 60_000}`;
        return Response.json({ url: `/api/jellyfin-preview?clip=${value}.${jellyfinSignature(server, "preview", value)}` },
          { headers: { "Cache-Control": "private, no-store" } });
      }
    }
    return fallback();
  } catch {
    return new Response(null, { status: 502 });
  }
}





