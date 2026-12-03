export type Segment = { start: number; end: number | null };
export type SegmentKind = "intro" | "recap" | "credits" | "preview" | "postCredits";
export type PlaybackSegments = Record<SegmentKind, Segment[]>;
export type SegmentLookup = {
  type: "movie" | "tv";
  tmdb_id?: number;
  imdb_id?: string;
  season?: number;
  episode?: number;
  duration_ms: number;
  anime?: "1";
};
