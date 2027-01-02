export type Platform = "netflix" | "disney" | "prime" | "hbo" | "paramount";
export type Media = {
  id: number;
  type: "movie" | "tv";
  title: string;
  overview: string;
  poster: string;
  backdrop: string;
  year: string;
  releaseDate?: string;
  rating: number;
  platform?: Platform;
  imdb?: string;
  tmdbId?: number;
  metadataSource?: "tvdb";
  originalLanguage?: string;
  originalTitle?: string;
  alternateTitles?: string[];
  keywords?: string[];
  synopsisTerms?: string;
  voteCount?: number;
  popularity?: number;
  discoveryTier?: "popular"|"niche"|"gem";
  cast?: string[];
  directors?: string[];
  runtime?: number;
  genres?: number[];
  brands?: string[];
  seasons?: { season_number: number; name: string; episode_count: number }[];
  episodes?: Episode[];
  live?: boolean;
  liveChannel?:{providerId:string;providerName?:string;channelId:string;channelType:string};
  playbackEpisode?: Pick<Episode,"name"|"overview"|"season_number"|"episode_number"|"runtime">;
};
export type Episode = {
  id: number;
  name: string;
  episode_number: number;
  metadataSource?: "tvdb";
  season_number: number;
  overview: string;
  still_path: string | null;
  thumbnail?: string;
  runtime?: number;
  air_date?: string|null;
};
export function metadataPath(path: string, media: Pick<Media,"imdb"|"id"|"title">) {
  if (media.imdb) return `${path}?imdb=${encodeURIComponent(media.imdb)}`;
  return media.id < 1e10 ? `${path}?title=${encodeURIComponent(media.title)}` : path;
}
export function episodeImage(episode: Episode) {
  return episode.thumbnail || (episode.still_path ? `https://image.tmdb.org/t/p/w300${episode.still_path}` : "");
}
export type EpisodeNumbering = {
  season:number;episode:number;absolute?:number;ordinal?:number;titles:string[];
  arcs:{season:number;name:string}[];
  providers:{provider:"kitsu"|"tvdb";seriesId:number;season?:number;episode:number;episodeId?:number;order?:string}[];
};
export type Source = {
  offlineId?: string;
  http?: import("./http-source.cjs").HttpSource;
  webPlayback?: "matroska" | "probe-matroska" | "compat-hls"|"compat-hybrid";
  webUrlUpgraded?: boolean;
  webRequestHeaders?: Record<string,string>;
  episodeNumbering?: EpisodeNumbering;
  operationId?: string;
  id: string;
  name: string;
  url: string;
  kind: "http" | "hls" | "dash" | "torrent";
  provider: string;
  providerId?: string;
  quality?: number;
  sizeBytes?: number;
  sizeLabel?: string;
  addonStream?: {infoHash?:string;url?:string;fileIdx?:number};
  languages?: string[];
  audioHint?: string;
  episodePack?: boolean;
  edition?: string;
  identityMatched?: boolean;
  seeders?: number;
  filename?: string;
  availability?: "direct" | "peers" | "unknown";
  origins?: string[];
  trackers?: string[];
  subtitles?: { url: string; lang: string; label: string }[];
  latency?: number;
  playbackHealth?: { samples: number; success: number; margin?: number };
  priority: number;
  infoHash?: string;
  fileIdx?: number;
};
export type ProviderConfig = {
  id: string;
  name: string;
  kind: "stremio" | "nuvio-plugin" | "direct" | "prowlarr" | "catalog-http" | "realdebrid" | "alldebrid";
  addonPlatform?: "stremio" | "nuvio";
  addonCatalogs?: boolean;
  addonTmdbStreams?: boolean;
  enabled: boolean;
  url: string;
  priority: number;
  mediaKey?: string;
  builtin?: boolean;
  setupNote?: string;
  configureUrl?: string;
  subtitles?: Source["subtitles"];
  directMedia?: Pick<Source, "quality" | "sizeBytes" | "languages"> & {userAgent?:string};
};
export type WatchNote = {key:string; note:string; rating:number|null};
export type Profile = {
  loginName?: string;
  id: string; name: string; color: string; avatar?: string;
  cloud?: boolean; locked?: boolean; needsPin?: boolean; remembered?:boolean;
};
export type ProfileBanner = {image:string;motion?:string};
export type ProfileReview = {id:string;title:string;text:string;createdAt:string};
export type ProfileContact = Pick<Profile,"id"|"name"|"color"|"loginName">;
export type ProfileCard = ProfileContact & Pick<Profile,"avatar"> & {banner?:ProfileBanner;reviews:ProfileReview[];contacts?:ProfileContact[]};
export type Progress = {
  key: string;
  platform?: Platform;
  season?: number;
  episode?: number;
  seconds: number;
  duration: number;
  updatedAt: string;
  media: Media;
  playback?: PlaybackFacts;
};
export type PlaybackFacts = {
  transport: Source["kind"];
  width: number;
  height: number;
  codec?: string;
  audio: string[];
  subtitles: string[];
};
export const platforms: {
  id: Platform;
  name: string;
  short: string;
  accent: string;
}[] = [
  { id: "netflix", name: "Netflix", short: "NETFLIX", accent: "#e50914" },
  { id: "disney", name: "Disney+", short: "Disney+", accent: "#70e4ee" },
  { id: "prime", name: "Prime Video", short: "prime video", accent: "#00a8e1" },
  { id: "hbo", name: "HBO Max", short: "HBO max", accent: "#bda5ff" },
  {
    id: "paramount",
    name: "Paramount+",
    short: "Paramount+",
    accent: "#0064ff",
  },
];
export const mediaKey = (
  m: Pick<Media, "type" | "id">,
  season?: number,
  episode?: number,
) => `${m.type}:${m.id}${season !== undefined ? `:${season}:${episode}` : ""}`;

