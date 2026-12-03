import {createHash} from "node:crypto";
import type {ResolveRequest} from "./luma/connect";
import type {ProviderConfig, Source} from "./types";

const freshMs = 12_000;
const lifetimeMs = 45_000;
const expiryMarginMs = 5_000;
const maxBytes = 2 * 1024 * 1024;

function lookupKey(provider: ProviderConfig, query: ResolveRequest) {
  return createHash("sha256").update(JSON.stringify([
    provider.id, provider.url, provider.kind, provider.name, provider.priority,
    query.key, query.type, query.season, query.episode, query.imdb, query.year,
    query.title, query.alternateTitles, query.absolute, query.preferredLanguage, query.maxQuality,
    query.numbering?.current,
  ])).digest("hex");
}

export function createSourceLookupCache(now = Date.now) {
  const entries = new Map<string, {at: number; bytes: number; sources: Source[]}>();
  let used = 0;

  function remove(key: string) {
    const entry = entries.get(key);
    if (entry) used -= entry.bytes;
    entries.delete(key);
  }

  return {
    read(provider: ProviderConfig, query: ResolveRequest) {
      const key = lookupKey(provider, query);
      const entry = entries.get(key);
      if (!entry) return;
      const time = now();
      if (time >= entry.at + lifetimeMs) {
        remove(key);
        return;
      }
      const sources = entry.sources.filter(source => !source.http?.expiresAt || source.http.expiresAt > time + expiryMarginMs);
      if (!sources.length) {
        remove(key);
        return;
      }
      return {sources, fresh: sources.length === entry.sources.length && time < entry.at + freshMs};
    },
    write(provider: ProviderConfig, query: ResolveRequest, sources: Source[]) {
      const key = lookupKey(provider, query);
      remove(key);
      const at = now();
      if (!sources.length) return;
      // Full provider responses may include private URLs. This cache stays in memory.
      const bytes = Buffer.byteLength(JSON.stringify(sources));
      if (bytes > maxBytes / 8) return;
      while (entries.size >= 128 || used + bytes > maxBytes) remove(entries.keys().next().value!);
      entries.set(key, {at, bytes, sources});
      used += bytes;
    },
  };
}
