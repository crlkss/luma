import { secret } from "./runtime-env";
import {gatewayRead,gatewayStatus} from "./catalog-gateway";
import type { Episode, Media } from "./types";

const base = "https://api4.thetvdb.com/v4/";
const imdbPattern = /^tt\d{7,10}$/;
const placeholder = /^(?:episodio|episode|cap[ií]tulo)\s*\d+$/i;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

export function hasTvdb() {
  return !!secret("TVDB_API_KEY").trim();
}
export async function catalogHasTvdb(){return hasTvdb()||!!(await gatewayStatus()).tvdb;}

let auth: { key: string; pin: string; expires: number; token: Promise<string> } | undefined;
function authenticate() {
  const key = secret("TVDB_API_KEY").trim();
  const pin = secret("TVDB_PIN").trim();
  if (auth?.key === key && auth.pin === pin && Date.now() < auth.expires) return auth.token;
  const token = (async () => {
    const result = await fetch(base + "login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apikey: key, ...(pin ? { pin } : {}) }),
      cache: "no-store", signal: AbortSignal.timeout(2200),
    });
    if (!result.ok) throw new Error("TheTVDB no disponible");
    const data = await result.json();
    const value = text(data.data?.token);
    if (!value) throw new Error("TheTVDB no devolvió un token");
    return value;
  })();
  const current = { key, pin, token, expires: Date.now() + 6 * 60 * 60 * 1000 };
  auth = current;
  void token.catch(() => { current.expires = Date.now() + 60000; });
  return token;
}

async function read(path: string, signal: AbortSignal, retry = true): Promise<any> {
  if(!hasTvdb()){
    const [route,query]=path.split("?",2);
    const response=await gatewayRead("tvdb",route,new URLSearchParams(query),2500);
    if(response.status===404)return;
    if(!response.ok)throw new Error("TheTVDB no disponible");
    return response.json();
  }
  const signed = authenticate();
  const token = await signed;
  const response = await fetch(base + path, {
    headers: { Authorization: "Bearer " + token }, cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
  });
  if (response.status === 401 && retry) {
    if (auth?.token === signed) auth = undefined;
    return read(path, signal, false);
  }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error("TheTVDB no disponible");
  return response.json();
}

function cache<T>(load: (signal: AbortSignal) => Promise<T>, store: Map<string, { value: Promise<T>; expires: number }>, key: string, ttl: number) {
  const old = store.get(key);
  if (old && old.expires > Date.now()) return old.value;
  store.delete(key);
  if (store.size >= 100) store.delete(store.keys().next().value!);
  const value = load(AbortSignal.timeout(4600));
  const entry = { value, expires: Date.now() + ttl };
  store.set(key, entry);
  void value.catch(() => { entry.expires = Date.now() + 30000; });
  return value;
}

const ids = new Map<string, { value: Promise<number | undefined>; expires: number }>();
async function identity(type: Media["type"], imdb: string) {
  if (!imdbPattern.test(imdb) || !await catalogHasTvdb()) return;
  return cache(async requestSignal => {
    const value = await read("search/remoteid/" + imdb, requestSignal);
    const rows = Array.isArray(value?.data) ? value.data : [];
    const matches = new Set<number>();
    for (const row of rows) {
      const id = row?.[type === "tv" ? "series" : "movie"]?.id;
      if (Number.isSafeInteger(id) && id > 0) matches.add(id);
    }
    return matches.size === 1 ? [...matches][0] : undefined;
  }, ids, type + ":" + imdb, 12 * 60 * 60 * 1000);
}

type Translation = { title: string; overview: string };
const details = new Map<string, { value: Promise<Translation | undefined>; expires: number }>();
export function tvdbDetail(type: Media["type"], imdb: string) {
  return cache(async signal => {
    const id = await identity(type, imdb);
    if (!id) return;
    const value = await read(`${type === "tv" ? "series" : "movies"}/${id}/translations/spa`, signal);
    if (value?.data?.language !== "spa") return;
    return { title: text(value.data.name), overview: text(value.data.overview) };
  }, details, type + ":" + imdb, 6 * 60 * 60 * 1000).catch(() => undefined);
}

type SpanishEpisode = { number: number; title: string; overview: string; date: string };
const seasons = new Map<string, { value: Promise<SpanishEpisode[]>; expires: number }>();
function spanishSeason(imdb: string, season: number) {
  return cache(async signal => {
    const id = await identity("tv", imdb);
    if (!id) return [];
    const episodes: SpanishEpisode[] = [];
    for (let page = 0; page < 8; page++) {
      const response = await read(`series/${id}/episodes/official/spa?page=${page}`, signal);
      const rows = response?.data?.episodes;
      if (!Array.isArray(rows)) break;
      for (const row of rows) {
        if (row.seriesId !== id || row.seasonNumber !== season || row.isMovie || !Number.isSafeInteger(row.number) || row.number < 1) continue;
        episodes.push({ number: row.number, title: text(row.name), overview: text(row.overview), date: text(row.aired) });
      }
      if (!response.links?.next || rows.some((row: {seasonNumber:number}) => row.seasonNumber > season)) break;
    }
    return episodes;
  }, seasons, imdb + ":" + season, 60 * 60 * 1000).catch(() => []);
}

const significantTitle = (name: string) => name.trim() && !placeholder.test(name);
const normalized = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
function sameEpisode(episode: Episode, match: SpanishEpisode) {
  const a = Date.parse(episode.air_date || "");
  const b = Date.parse(match.date);
  if (Number.isFinite(a) && Number.isFinite(b)) return Math.abs(a - b) <= 86400000;
  return !!significantTitle(episode.name) && !!significantTitle(match.title) && normalized(episode.name) === normalized(match.title);
}

export async function enrichTvdbEpisodes(imdb: string | undefined, season: number, episodes: Episode[], preferSpanish = false) {
  if (!imdb || !episodes.length ||
      (!preferSpanish && episodes.every(episode => significantTitle(episode.name) && text(episode.overview)))) return episodes;
  if(!await catalogHasTvdb())return episodes;
  const localized = await spanishSeason(imdb, season);
  const matches = new Map<number, SpanishEpisode | null>();
  for (const episode of localized) matches.set(episode.number, matches.has(episode.number) ? null : episode);
  return episodes.map(episode => {
    const match = matches.get(episode.episode_number);
    if (!match || episode.season_number !== season || !sameEpisode(episode, match)) return episode;
    const name = significantTitle(match.title) && (preferSpanish || !significantTitle(episode.name)) ? match.title : episode.name;
    const overview = match.overview && (preferSpanish || !text(episode.overview)) ? match.overview : episode.overview;
    return name === episode.name && overview === episode.overview ? episode : { ...episode, name, overview, metadataSource: "tvdb" as const };
  });
}

