import type { PlaybackSegments, Segment, SegmentKind, SegmentLookup } from "./playback-segment-types";

const kinds: SegmentKind[] = ["intro", "recap", "credits", "preview", "postCredits"];
const fields = { intro: "intro", recap: "recap", credits: "outro", preview: "preview", postCredits: "post_credits" };
type Candidate = Segment & { kind: SegmentKind; rank: number; source: string };
type ReadJson = (url: string, timeout?: number) => Promise<unknown>;

async function readJson(url: string, timeout = 2800): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
  if (!response.ok) return null;
  return response.json();
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function segment(kind: SegmentKind, start: number | undefined, end: number | null | undefined, duration: number): Segment | undefined {
  if (start === undefined || start < 0 || start >= duration || end === undefined) return;
  if ((kind === "intro" || kind === "recap") && (end === null || end - start > 300 || start > Math.min(900, duration * .4))) return;
  if ((kind === "credits" || kind === "preview" || kind === "postCredits") && start < duration * .5) return;
  if (end !== null && (end > duration + (kind === "postCredits" ? 35 : 2) || Math.min(end, duration) - start < 2)) return;
  return { start, end: end === null ? null : Math.min(end, duration) };
}

function fromMs(kind: SegmentKind, value: unknown, duration: number, nullMeansBeginning = false) {
  const { start_ms: start, end_ms: end } = object(value);
  const startMs = start === null && nullMeansBeginning ? 0 : number(start);
  const endMs = number(end);
  return segment(kind, startMs === undefined ? undefined : startMs / 1000,
    end === null ? null : endMs === undefined ? undefined : endMs / 1000, duration);
}

function fromTheIntroDb(value: unknown, query: SegmentLookup): Candidate[] {
  const data = object(value);
  if (data.type !== query.type || (query.type === "tv" && (data.season !== query.season || data.episode !== query.episode))) return [];
  const group = number(data.group_duration_ms);
  const distance = group == null ? undefined : Math.abs(group - query.duration_ms);
  if (distance !== undefined && distance > 15000) return [];
  const rank = distance === undefined ? 22 : distance <= 2500 ? 55 : 35;
  return kinds.flatMap(kind => {
    const rows = data[kind];
    return Array.isArray(rows) ? rows.flatMap(row => {
      const marker = fromMs(kind, row, query.duration_ms / 1000, true);
      return marker ? [{ ...marker, kind, rank, source: "theintrodb" }] : [];
    }) : [];
  });
}

function fromSkipDb(value: unknown, query: SegmentLookup): Candidate[] {
  const data = object(value);
  if (data.imdb_id !== query.imdb_id || (query.type === "tv" && (data.season !== query.season || data.episode !== query.episode))) return [];
  return kinds.flatMap(kind => {
    const row = object(object(data.segments)[fields[kind]]);
    if (row.match !== "exact" && row.match !== "shifted" && row.match !== "agnostic") return [];
    const marker = fromMs(kind, row, query.duration_ms / 1000);
    const rank = row.match === "exact" ? 50 : row.match === "shifted" ? 32 : 18;
    return marker ? [{ ...marker, kind, rank, source: "skipdb" }] : [];
  });
}

function fromIntroDbApp(value: unknown, query: SegmentLookup): Candidate[] {
  const data = object(value);
  if (data.imdb_id !== query.imdb_id || data.media_type !== query.type ||
      (query.type === "tv" && (data.season !== query.season || data.episode !== query.episode))) return [];
  return kinds.flatMap(kind => {
    const row = object(data[fields[kind]]);
    const marker = fromMs(kind, row, query.duration_ms / 1000);
    return marker ? [{ ...marker, kind, rank: 20, source: "introdb.app" }] : [];
  });
}

function fromChaptersDb(value: unknown, query: SegmentLookup): Candidate[] {
  const data = object(value);
  if (data.type !== "movie" || data.imdbId !== query.imdb_id || !Array.isArray(data.chapters)) return [];
  const duration = query.duration_ms / 1000;
  const markers: Candidate[] = [];
  const labels: Record<string, SegmentKind> = {
    "opening credits": "intro", "opening titles": "intro", intro: "intro",
    "end credits": "credits", "closing credits": "credits", "post credits": "postCredits",
    "post credits scene": "postCredits", "mid credits scene": "postCredits",
  };
  for (const group of data.chapters) {
    if (!Array.isArray(group?.entries)) continue;
    const chapters = group.entries.flatMap((value: unknown) => {
      const { time, name } = object(value);
      if (typeof time !== "string" || typeof name !== "string") return [];
      const parts = /^(\d{2}):([0-5]\d):([0-5]\d(?:\.\d{1,3})?)$/.exec(time);
      if (!parts) return [];
      return [{ start: +parts[1] * 3600 + +parts[2] * 60 + +parts[3], name: name.toLowerCase().trim().replace(/[-–]+/g, " ") }];
    }).sort((a: { start: number }, b: { start: number }) => a.start - b.start);
    const last = chapters.at(-1)?.start;
    if (chapters.length < 3 || last === undefined || last >= duration || duration - last > 480) continue;
    for (const [i, row] of chapters.entries()) {
      const kind = labels[row.name];
      if (!kind || (kind === "credits" && duration - row.start > 480)) continue;
      const marker = segment(kind, row.start, chapters[i + 1]?.start ?? null, duration);
      if (marker) markers.push({ ...marker, kind, rank: 10, source: "chaptersdb" });
    }
  }
  return kinds.flatMap(kind => {
    const options = markers.filter(item => item.kind === kind);
    const first = options[0];
    return first && options.every(item => Math.abs(item.start - first.start) <= 2 && item.end === first.end) ? [first] : [];
  });
}

type AnimeMatch = { anidb: number; mal: number[]; episode: number };
type AnimeRun = AnimeMatch & { season: number; length: number; first: number };
type AnimeIndex = { tv: Map<number, AnimeRun[]>; movies: Map<number, AnimeMatch[]> };
const animeMapUrl = "https://github.com/cplieger/animap/releases/latest/download/animap.json";
const animeTimestampsUrl = "https://raw.githubusercontent.com/jonbarrow/open-anime-timestamps/master/timestamps.json";

function animeIndex(value: unknown): AnimeIndex {
  const index: AnimeIndex = { tv: new Map(), movies: new Map() };
  const rows = object(value).anime;
  if (!Array.isArray(rows)) return index;
  for (const row of rows) {
    const anidb = number(row.anidb_id);
    if (!anidb || !Array.isArray(row.episodes)) continue;
    const mal: number[] = Array.isArray(row.mal_ids) ? row.mal_ids.filter((id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0) : [];
    for (const run of row.episodes) {
      if (run.kind !== "regular" || !run.start || !run.end || run.end < run.start) continue;
      if (row.type === "MOVIE" && run.start === 1 && run.end === 1 && Array.isArray(run.tmdb_movies)) {
        for (const id of run.tmdb_movies) {
          const matches = index.movies.get(id) || [];
          matches.push({ anidb, mal, episode: 1 });
          index.movies.set(id, matches);
        }
      }
      if (!row.tvdb_id || !Array.isArray(run.tvdb)) continue;
      for (const tv of run.tvdb) {
        const length = run.end - run.start + 1;
        if (!Array.isArray(tv.episode_ids) || tv.episode_ids.length !== length || new Set(tv.episode_ids).size !== length) continue;
        const matches = index.tv.get(row.tvdb_id) || [];
        matches.push({ anidb, mal, episode: run.start, season: tv.season, length, first: tv.episode });
        index.tv.set(row.tvdb_id, matches);
      }
    }
  }
  return index;
}

type AudioMarkers = { opening?: number; ending?: number; preview?: number };
function openAnimeIndex(value: unknown) {
  const index = new Map<string, AudioMarkers>();
  for (const [id, rows] of Object.entries(object(value))) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (row.source !== "open_anime_timestamps" || !Number.isInteger(row.episode_number)) continue;
      const valid = (value: unknown) => typeof value === "number" && value >= 0 ? value : undefined;
      index.set(id + ":" + row.episode_number, { opening: valid(row.opening_start), ending: valid(row.ending_start), preview: valid(row.preview_start) });
    }
  }
  return index;
}

function dataset<T>(transform: (value: unknown) => T) {
  let request: Promise<T | undefined> | undefined;
  let expires = 0;
  return (url: string, read: ReadJson) => {
    if (!request || Date.now() >= expires) {
      expires = Date.now() + 24 * 60 * 60 * 1000;
      request = read(url, 5500).then(value => {
        if (value) return transform(value);
        expires = Date.now() + 60000;
      }).catch(() => { expires = Date.now() + 60000; return undefined; });
    }
    return request;
  };
}
const readAnimeMap = dataset(animeIndex);
const readOpenAnime = dataset(openAnimeIndex);

function fromAniSkip(value: unknown, duration: number, audio?: AudioMarkers): Candidate[] {
  const rows = object(value).results;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    const kind: SegmentKind | undefined = row.skipType === "op" || row.skipType === "mixed-op" ? "intro"
      : row.skipType === "ed" || row.skipType === "mixed-ed" ? "credits" : row.skipType === "recap" ? "recap" : undefined;
    const length = number(row.episodeLength);
    if (!kind || length === undefined || Math.abs(length - duration) > 8) return [];
    const { startTime, endTime } = object(row.interval);
    const marker = segment(kind, number(startTime), number(endTime), duration);
    if (!marker) return [];
    const hint = kind === "intro" ? audio?.opening : kind === "credits" ? audio?.ending : undefined;
    const rank = (Math.abs(length - duration) <= 2.5 ? 45 : 33) + (hint !== undefined && Math.abs(hint - marker.start) <= 2 ? 3 : 0);
    return [{ ...marker, kind, rank, source: "aniskip" }];
  });
}

async function animeCandidates(query: SegmentLookup, read: ReadJson): Promise<Candidate[]> {
  if (!query.anime) return [];
  const idType = query.tmdb_id ? "tmdb" : "imdb";
  const id = query.tmdb_id || query.imdb_id;
  const [index, identities] = await Promise.all([
    readAnimeMap(animeMapUrl, read),
    query.type === "tv" || !query.tmdb_id ? read("https://animap.id/api/map/" + idType + "/" + id).catch(() => null) : null,
  ]);
  if (!index) return [];
  let matches: AnimeMatch[] = [];
  if (query.type === "movie") {
    const references = object(identities).tmdb_id;
    const movieIds = Array.isArray(references) ? references.flatMap(item => item.type === "movie" && number(item.id) ? [item.id as number] : []) : [];
    const id = query.tmdb_id ?? (movieIds.length === 1 ? movieIds[0] : undefined);
    if (id) matches = index.movies.get(id) || [];
  }
  if (query.type === "tv" && query.episode !== undefined) {
    const tvdb = object(identities).tvdb_id;
    if (!Array.isArray(tvdb) || tvdb.length !== 1) return [];
    const episode = query.episode;
    matches = (index.tv.get(tvdb[0]) || []).flatMap(run => {
      const offset = episode - run.first;
      return run.season === query.season && offset >= 0 && offset < run.length
        ? [{ ...run, episode: run.episode + offset }] : [];
    });
  }
  const unique = new Map(matches.map(match => [match.anidb + ":" + match.episode, match]));
  if (unique.size !== 1) return [];
  const match = [...unique.values()][0];
  const duration = query.duration_ms / 1000;
  const params = new URLSearchParams({ episodeLength: String(duration) });
  for (const kind of ["op", "ed", "recap", "mixed-op", "mixed-ed"]) params.append("types", kind);
  const [audio, ...responses] = await Promise.all([
    readOpenAnime(animeTimestampsUrl, read),
    ...match.mal.slice(0, 3).map(id => read(`https://api.aniskip.com/v2/skip-times/${id}/${match.episode}?${params}`).catch(() => null)),
  ]);
  const markers = audio?.get(match.anidb + ":" + match.episode);
  const candidates = responses.flatMap(value => fromAniSkip(value, duration, markers));
  // A matched ending and an independently detected preview protect the scene after the ending.
  const ending = candidates.find(item => item.kind === "credits" && markers?.ending !== undefined && Math.abs(markers.ending - item.start) <= 2);
  const preview = markers?.preview;
  if (ending?.end != null && preview !== undefined && Math.abs(preview - ending.end) <= 3) {
    const marker = segment("preview", preview, null, duration);
    if (marker) candidates.push({ ...marker, kind: "preview", rank: 21, source: "open-anime-timestamps" });
  }
  return candidates;
}

function choose(candidates: Candidate[], duration: number): PlaybackSegments {
  const ranked = candidates.map(item => {
    const agrees = candidates.some(other => other.source !== item.source && other.kind === item.kind &&
      Math.abs(other.start - item.start) <= 3 && Math.abs((other.end ?? duration) - (item.end ?? duration)) <= 4);
    return { ...item, rank: item.rank + (agrees ? 13 : 0) };
  }).sort((a, b) => b.rank - a.rank);
  const selected: Candidate[] = [];
  for (const item of ranked) {
    const conflict = selected.some(other => {
      if (item.kind === other.kind) return item.source !== "theintrodb" || other.source !== item.source;
      if (!["intro", "recap"].includes(item.kind) || !["intro", "recap"].includes(other.kind)) return false;
      return Math.min(item.end ?? duration, other.end ?? duration) - Math.max(item.start, other.start) > 2;
    });
    if (!conflict) selected.push(item);
  }
  return Object.fromEntries(kinds.map(kind => [
    kind, selected.filter(item => item.kind === kind).map(({ start, end }) => ({ start, end })).sort((a, b) => a.start - b.start),
  ])) as PlaybackSegments;
}

export async function lookupPlaybackSegments(query: SegmentLookup, read: ReadJson = readJson): Promise<PlaybackSegments> {
  const params = new URLSearchParams();
  if (query.imdb_id) params.set("imdb_id", query.imdb_id);
  if (query.type === "tv") {
    params.set("season", String(query.season));
    params.set("episode", String(query.episode));
  }
  const theIntro = new URLSearchParams(params);
  if (query.tmdb_id) {
    theIntro.delete("imdb_id");
    theIntro.set("tmdb_id", String(query.tmdb_id));
  }
  theIntro.set("type", query.type);
  theIntro.set("duration_ms", String(query.duration_ms));
  theIntro.set("details", "true");
  const skip = new URLSearchParams(params);
  skip.set("duration", String(query.duration_ms / 1000));
  const introApp = new URLSearchParams(params);
  if (query.type === "movie") introApp.set("is_movie", "true");
  const [a, b, c, anime, chapters] = await Promise.all([
    read("https://api.theintrodb.org/v4/media?" + theIntro).catch(() => null),
    query.imdb_id ? read("https://api.skipdb.tv/api/segments?" + skip).catch(() => null) : null,
    query.imdb_id && query.season !== 0 ? read("https://api.introdb.app/segments?" + introApp).catch(() => null) : null,
    animeCandidates(query, read).catch(() => []),
    query.type === "movie" && query.imdb_id ? read("https://chaptersdb.com/api/v1/show/" + query.imdb_id).catch(() => null) : null,
  ]);
  const candidates = [...fromTheIntroDb(a, query), ...fromSkipDb(b, query), ...fromIntroDbApp(c, query), ...anime, ...fromChaptersDb(chapters, query)];
  return choose(candidates, query.duration_ms / 1000);
}




