import {createHmac} from "node:crypto";
import {secret} from "./runtime-env";
import {httpUrl} from "./security";

export const jellyfinId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
export type Item = { Id: string; Type?: string; ProviderIds?: Record<string, string> };
export type Jellyfin = { base: URL; key: string; user: string };
type Library = Map<string, string[]>;

export function readJellyfinConfig(): Jellyfin | undefined {
  const key = secret("JELLYFIN_API_KEY").trim();
  const user = secret("JELLYFIN_USER_ID").trim();
  const address = secret("JELLYFIN_URL").trim();
  if (!address || !key || !user) return;
  if (user && !jellyfinId.test(user)) throw new Error("JELLYFIN_USER_ID inválido");
  const base = httpUrl(address);
  base.pathname = base.pathname.replace(/\/*$/, "/");
  base.search = "";
  base.hash = "";
  return { base, key, user };
}

export function jellyfinRequest(server: Jellyfin, path: string, params: Record<string, string>, signal: AbortSignal, range?: string) {
  const url = new URL(path, server.base);
  url.search = new URLSearchParams({ ...params, userId: server.user }).toString();
  return fetch(url, {
    signal, redirect: "manual", cache: "no-store",
    headers: { "X-Emby-Token": server.key, "Accept-Encoding": "identity", ...(range ? { Range: range } : {}) },
  });
}

export function jellyfinSignature(server: Jellyfin, scope: string, value: string) {
  return createHmac("sha256", server.key).update(`${scope}:${server.user}:${value}`).digest("hex");
}

let library: { server: string; expires: number; items: Promise<Library> } | undefined;

export function loadLibrary(server: Jellyfin) {
  const serverId = jellyfinSignature(server, 'index', server.base.href);
  if (library?.server === serverId && library.expires > Date.now()) return library.items;
  const items = (async () => {
    const index: Library = new Map();
    const signal = AbortSignal.timeout(15000);
    const limit = 500;
    for (let start = 0; ; start += limit) {
      const response = await jellyfinRequest(server, "Items", {
        recursive: "true", includeItemTypes: "Movie,Series", fields: "ProviderIds",
        enableImages: "false", enableUserData: "false", enableTotalRecordCount: "false",
        startIndex: String(start), limit: String(limit), sortBy: "SortName",
      }, signal);
      if (!response.ok) throw new Error("Jellyfin no devolvió el catálogo");
      const { Items }: { Items: Item[] } = await response.json();
      for (const item of Items) {
        const type = item.Type === "Series" ? "tv" : item.Type === "Movie" ? "movie" : undefined;
        const providerIds = Object.entries(item.ProviderIds ?? {});
        if (!type || !jellyfinId.test(item.Id)) continue;
        for (const [provider, id] of providerIds) {
          if (!/^(tmdb|imdb)$/i.test(provider) || !/^(?:\d+|tt\d+)$/.test(id)) continue;
          const key = `${type}:${id}`;
          const ids = index.get(key);
          if (ids) ids.push(item.Id);
          else index.set(key, [item.Id]);
        }
      }
      if (Items.length < limit) return index;
    }
  })();
  library = { server: serverId, expires: Date.now() + 5 * 60_000, items };
  void items.catch(() => { if (library?.items === items) library.expires = Date.now() + 15_000; });
  return items;
}

