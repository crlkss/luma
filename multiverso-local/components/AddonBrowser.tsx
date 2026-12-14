"use client";
import { useRef, useState } from "react";
import { ProviderConfig, Media, Source } from "@/lib/types";
import { Artwork } from "./Primitives";
import {normalizeCinemeta} from "@/lib/cinemeta-format";
import {cineHackStreamNotice,isCineHackManifest} from "@/lib/cinehack";
export default function AddonBrowser({
  provider,
  onPlay,
  openInLuma,
}: {
  provider: ProviderConfig;
  openInLuma?: (media: Media) => void;
  onPlay: (media: Media, sources: Source[], key: string, preferred?:string) => void;
}) {
  const cineHack=isCineHackManifest(provider.url);
  const resultRef=useRef<HTMLDivElement>(null);
  const [selection,setSelection]=useState<{media:Media;sources:Source[];key:string;external:boolean}>();
  const [manifest, setManifest] = useState<any>(null),
    [items, setItems] = useState<any[]>([]),
    [meta, setMeta] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [catalog, setCatalog] = useState<any>(null),
    [query, setQuery] = useState("");
  async function request(
    resource: string,
    type = "",
    id = "",
    extra: Record<string, string> = {},
  ) {
    const r = await fetch("/api/addon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: provider.id,
        resource,
        type,
        id,
        extra,
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      if(cineHack&&resource==="stream")
        throw new Error("CineHack no pudo abrir esta ficha. Revisa tu manifiesto personal y el acceso a TorBox en CineHack.");
      throw new Error(data.error);
    }
    return data;
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function load(c: any, search = "") {
    setCatalog(c);
    setMeta(null);
    setSelection(undefined);
    const data = await request(
      "catalog",
      c.type,
      c.id,
      search ? { search } : {},
    );
    setItems(data.metas || []);
  }
  async function play(id: string,video?:{season?:number;episode?:number;title?:string;name?:string;overview?:string}) {
    if (!meta) return;
    setSelection(undefined);
    const d = await request("stream", meta.type, id);
    const media: Media = {
      id: Array.from(`${provider.id}:${meta.id}`).reduce(
        (h: any, c: any) => (h * 31 + c.charCodeAt(0)) % 999999999,
        7,
      ) as number,
      type: meta.type === "series" ? "tv" : "movie",
      title: meta.name,
      overview: meta.description || "",
      poster: meta.poster || "",
      backdrop: meta.background || "",
      year: meta.releaseInfo || "",
      rating: 0,
    };
    const episodic=!!video&&Number.isInteger(video.season)&&video.season!>=0&&Number.isInteger(video.episode)&&video.episode!>0;
    if(cineHack&&video){
      media.type="tv";
      if(episodic)media.playbackEpisode={season_number:video.season!,episode_number:video.episode!,
        name:video.title||video.name||"Episodio "+video.episode,overview:video.overview||""};
    }
    const key=cineHack?(episodic?`tv:${media.id}:${video!.season}:${video!.episode}`:
      `${media.type}:${video?Array.from(id).reduce((hash,char)=>(hash*31+char.charCodeAt(0))%999999999,media.id):media.id}`):`addon:${provider.id}:${id}`;
    if(cineHack){
      const sources:Array<Source>=Array.isArray(d.sources)?d.sources:[];
      setSelection({media,sources,key,external:!!d.externalOnly});
      requestAnimationFrame(()=>resultRef.current?.scrollIntoView({block:"nearest"}));
      return;
    }
    if (!d.sources?.length)
      throw new Error(d.message||"El complemento no devolvió una fuente compatible");
    onPlay(media, d.sources,key);
  }
  return (
    <section className="addon-browser">
      <button
        className="secondary"
        disabled={busy}
        onClick={() => run(async () => setManifest(await request("manifest")))}
      >
        Explorar {provider.name}
      </button>
      {manifest && (
        <>
          {openInLuma&&!manifest.catalogs?.length&&<p className="muted">Este complemento se consulta al buscar fuentes.</p>}
          <div className="addon-catalogs">
            {(manifest.catalogs || []).map((c: any) => (
              <button
                className="secondary"
                key={`${c.type}:${c.id}`}
                disabled={busy}
                onClick={() => run(() => load(c))}
              >
                {c.name || c.id}
              </button>
            ))}
          </div>
          {catalog &&
            (catalog.extra || []).some((e: any) => e.name === "search") && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => load(catalog, query));
                }}
              >
                <label>
                  Buscar en el complemento
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <button className="secondary">Buscar</button>
              </form>
            )}
          <div className="addon-grid">
            {items.map((m) => (
              <button
                key={m.id}
                onClick={() =>
                  run(async () => {
                    setSelection(undefined);
                    const type=m.type||catalog?.type;
                    const movie=openInLuma&&normalizeCinemeta(m,type==="series"?"tv":"movie");
                    if(movie){openInLuma(movie);return;}
                    const d = await request("meta", type, m.id);
                    setMeta({ ...m, ...d.meta });
                  })
                }
              >
                <Artwork src={m.poster || ""} alt={m.name} />
                <strong>{m.name}</strong>
              </button>
            ))}
          </div>
          {catalog && items.length >= 100 && (
            <button
              className="secondary"
              onClick={() =>
                run(async () => {
                  const d = await request("catalog", catalog.type, catalog.id, {
                    skip: String(items.length),
                    ...(query ? { search: query } : {}),
                  });
                  setItems((old) => [...old, ...(d.metas || [])]);
                })
              }
            >
              Más resultados
            </button>
          )}
          {meta && (
            <div className="addon-detail">
              <h3>{meta.name}</h3>
              <p>{meta.description}</p>
              {meta.type === "series" || (meta.type==="anime"&&meta.videos?.length) ? (
                (meta.videos || []).map((v: any) => (
                  <button
                    className="secondary"
                    key={v.id}
                    onClick={() => run(() => play(v.id,v))}
                  >
                    {v.season ? `T${v.season} E${v.episode} · ` : ""}
                    {v.title || v.name}
                  </button>
                ))
              ) : (
                <button
                  className="primary"
                  onClick={() => run(() => play(meta.id))}
                >
                  {cineHack?"Buscar fuentes":"Reproducir"}
                </button>
              )}
              {selection&&<div className="addon-cinehack-sources" ref={resultRef}>
                {selection.sources.length>0&&<h4>Fuentes para reproducir en Luma</h4>}
                {selection.sources.map(source=><button key={source.id} type="button" className="secondary"
                  onClick={()=>onPlay(selection.media,selection.sources,selection.key,source.id)}>{source.name}</button>)}
                {(selection.external||!selection.sources.length)&&<p role="status">{cineHackStreamNotice(selection.external)}</p>}
              </div>}
            </div>
          )}
        </>
      )}
      {busy && <p role="status">Consultando complemento…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
