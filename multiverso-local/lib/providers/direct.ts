import {contract as mediaContract} from "../http-source.cjs";
import {secret} from "../runtime-env";
import {httpUrl} from "../security";
import {libraryId,librarySources} from "../open-media";
import type {ProviderConfig,Source} from "../types";
import type {Provider,ResolveRequest} from "./types";
import {kindOf} from "./source-ranking";

export class DirectProvider implements Provider {
  constructor(private config: ProviderConfig) {}
  async resolve(q: ResolveRequest): Promise<Source[]> {
    const c = this.config;
    if(c.id===libraryId)return librarySources(q.key,c.priority,q.imdb);
    if (c.mediaKey !== q.key) return [];
    return [
      {
        id: c.id,
        name: c.name,
        url: c.url,
        kind: kindOf(c.url),
        http: mediaContract(c.url,c.id,{allowPrivate:true,resourceId:c.id}),
        provider: c.name,
        priority: c.priority,
        subtitles: c.subtitles,
      },
    ];
  }
}
export class DebridProvider implements Provider {
  constructor(private config: ProviderConfig) {}
  async resolve(q: ResolveRequest): Promise<Source[]> {
    const c = this.config;
    if (
      c.mediaKey !== q.key ||
      (c.kind !== "realdebrid" && c.kind !== "alldebrid")
    )
      return [];
    const url = await debrid(c.kind, c.url);
    return [
      {
        id: c.id,
        name: c.name,
        url,
        kind: kindOf(url),
        provider: c.name,
        priority: c.priority,
      },
    ];
  }
}

export async function debrid(kind: "realdebrid" | "alldebrid", link: string) {
  httpUrl(link);
  const token =
    kind === "realdebrid"
      ? secret("REAL_DEBRID_TOKEN")
      : secret("ALLDEBRID_TOKEN");
  if (!token)
    throw new Error(
      `Configura ${kind === "realdebrid" ? "REAL_DEBRID_TOKEN" : "ALLDEBRID_TOKEN"} en el servidor`,
    );
  const response =
    kind === "realdebrid"
      ? await fetch("https://api.real-debrid.com/rest/1.0/unrestrict/link", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: new URLSearchParams({ link }),
          signal: AbortSignal.timeout(10000),
        })
      : await fetch(
          `https://api.alldebrid.com/v4/link/unlock?agent=multiverso&link=${encodeURIComponent(link)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(10000),
          },
        );
  if (!response.ok) throw new Error(`Debrid respondió ${response.status}`);
  const data = await response.json();
  const url = kind === "realdebrid" ? data.download : data.data?.link;
  if (!url) throw new Error("El servicio no devolvió un enlace reproducible");
  httpUrl(url);
  return url;
}
