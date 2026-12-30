"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Film, Play } from "lucide-react";
import MenuSelect from "./MenuSelect";
import {episodeImage,mediaKey,metadataPath,type Episode,type Media,type Progress} from "@/lib/types";
import {isFinished} from "@/lib/watch-progress";
import {episodeHasAired,watchEpisodeUpdates} from "./episode-refresh";

const EPISODE_WINDOW=48;

export default function EpisodePicker({ media, playKey, progress, onSelect }: {
  media: Media;
  playKey: string;
  progress?: Progress[];
  onSelect: (episode: Episode) => Promise<void>;
}) {
  const [, , currentSeason, currentEpisode] = playKey.split(":").map(Number);
  const [expanded,setExpanded]=useState<number>();
  const revealed=useRef(new Set<number>());
  const marks=new Map(progress?.map(record=>[record.key,record]));
  const [season, setSeason] = useState(currentSeason);
  const [seasons, setSeasons] = useState(media.seasons ?? []);
  const [result, setResult] = useState<{ season: number; episodes?: Episode[] }>();
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<number>();
  const [windowStart,setWindowStart]=useState(()=>season===currentSeason?Math.max(0,currentEpisode-24):0);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const lastAutoScroll=useRef<number|null>(null);
  function resetScroll(){
    const scroller=list.current?.closest<HTMLElement>(".player-menu-body");
    if(scroller)scroller.scrollTop=0;
  }
  const cache = useRef(new Map<number, Episode[]>());

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/detail/tv/${media.id}`, { signal: controller.signal })
      .then(async response => { if (response.ok) return response.json(); })
      .then(data => {
        if (!controller.signal.aborted && Array.isArray(data?.seasons)) setSeasons(data.seasons);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [media.id, media.seasons]);

  useEffect(() => {
    setWindowStart(season===currentSeason?Math.max(0,currentEpisode-24):0);
    const cached = cache.current.get(season);
    if (cached) setResult({ season, episodes: cached });
    const controller = new AbortController();
    let pending=false;
    const refresh=()=>{
    if(pending)return;
    pending=true;
    void fetch(metadataPath(`/api/season/${media.id}/${season}`,media), { signal: controller.signal,cache:"no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        const episodes: Episode[] = Array.isArray(data.episodes) ? data.episodes : [];
        if (controller.signal.aborted) return;
        episodes.sort((a, b) => a.episode_number - b.episode_number);
        cache.current.set(season, episodes);
        setResult({ season, episodes });
      })
      .catch(() => { if (!controller.signal.aborted&&!cache.current.has(season)) setResult({ season }); })
      .finally(()=>{pending=false;});
    };
    refresh();
    const stop=watchEpisodeUpdates(refresh);
    return () => {stop();controller.abort();};
  }, [media.id, season, retry]);

  useEffect(() => {
    if(lastAutoScroll.current===season)return;
    const active=list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const scroller=list.current?.closest<HTMLElement>('.player-menu-body');
    if(!active||!scroller)return;
    lastAutoScroll.current=season;
    const row=active.getBoundingClientRect(), surface=scroller.getBoundingClientRect();
    if(row.bottom>surface.bottom-12)scroller.scrollTop+=row.bottom-surface.bottom+20;
  }, [result,season]);

  async function select(episode: Episode) {
    setError("");
    setPending(episode.id);
    try { await onSelect(episode); }
    catch (error) { setError(error instanceof Error ? error.message : "No se pudo abrir el episodio."); }
    finally { setPending(undefined); }
  }

  const options = seasons.filter(item => item.episode_count > 0 || item.season_number === currentSeason);
  if (!options.some(item => item.season_number === currentSeason)) {
    options.push({ season_number: currentSeason, name: "", episode_count: 0 });
  }
  options.sort((a, b) => a.season_number - b.season_number);
  const loaded = result?.season === season;
  const seasonEpisodes=result?.episodes??[];
  useEffect(()=>{
    if(loaded&&windowStart+EPISODE_WINDOW>seasonEpisodes.length)
      setWindowStart(Math.max(0,seasonEpisodes.length-EPISODE_WINDOW));
  },[loaded,seasonEpisodes.length,windowStart]);
  const visibleEpisodes=seasonEpisodes.slice(windowStart,windowStart+EPISODE_WINDOW);
  return <div className="episode-picker">
    <div className="episode-picker-season">
      <MenuSelect variant="season" label="Temporada" value={season} disabled={pending!==undefined}
        onChange={value=>{if(Number(value)!==season){setError("");setExpanded(undefined);resetScroll();lastAutoScroll.current=null;setSeason(Number(value));}}}
        options={options.map(item=>({value:item.season_number,label:item.name||
          (item.season_number===0?"Especiales":`Temporada ${item.season_number}`)}))}/>
    </div>
    {loaded&&result.episodes?.some(episode=>episode.metadataSource==="tvdb")&&
      <small className="tvdb-credit">Datos de episodios de <a href="https://thetvdb.com/" target="_blank" rel="noreferrer">TheTVDB</a></small>}
    {error && <p role="alert">{error}</p>}
    <div className="episode-picker-list" ref={list} aria-busy={!loaded || pending !== undefined}>
      {!loaded && <p role="status">Cargando episodios…</p>}
      {loaded && !result.episodes && <div><p role="status">No se pudo consultar la temporada.</p>
        <button onClick={() => { setResult(undefined); setRetry(value => value + 1); }}>Reintentar</button>
      </div>}
      {loaded && result.episodes?.length === 0 && <p>No hay episodios disponibles.</p>}
      {loaded&&windowStart>0&&<button type="button" className="episode-picker-window" onClick={()=>setWindowStart(Math.max(0,windowStart-EPISODE_WINDOW))}>
        Mostrar episodios anteriores
      </button>}
      {loaded&&visibleEpisodes.map(episode => {
        const current = season === currentSeason && episode.episode_number === currentEpisode;
        const aired=episodeHasAired(episode);
        const record=marks.get(mediaKey(media,season,episode.episode_number));
        const percent=record&&record.duration>0?isFinished(record,"tv")?100:
          Math.round(Math.min(1,Math.max(0,record.seconds/record.duration))*100):0;
        const open=expanded===episode.id;
        const title=episode.name||"Episodio";
        return <div key={episode.id} className="episode-picker-row" data-expanded={open}>
          <button type="button" className="episode-picker-item" aria-expanded={open}
            aria-controls={`episode-preview-${episode.id}`} aria-current={current||undefined}
            disabled={pending!==undefined} onClick={()=>{if(!open)revealed.current.add(episode.id);setExpanded(open?undefined:episode.id);}}>
            <span className="episode-picker-number">{episode.episode_number}</span>
            <span className="episode-picker-copy">
              <strong>{title}</strong>
            </span>
            <progress className="episode-picker-progress" value={percent} max={100} aria-label={`Progreso de ${title}`}/>
            {current?<Check size={16} aria-hidden="true"/>:<ChevronDown size={16} className="episode-expand-icon" aria-hidden="true"/>}
          </button>
          <div id={`episode-preview-${episode.id}`} className="episode-picker-preview" inert={!open} aria-hidden={!open}>
            <div className="episode-picker-clip">
              <div className="episode-picker-detail">
                <span className="episode-picker-art">
                  {revealed.current.has(episode.id)&&episodeImage(episode)?<img loading="lazy" alt="" src={episodeImage(episode)}/>:<Film size={17}/>}
                </span>
                <div>
                  {episode.runtime?<small>{episode.runtime} min</small>:null}
                  {episode.overview&&<p>{episode.overview}</p>}
                </div>
                {current?<span className="episode-picker-note">En reproducción</span>:!aired?
                  <span className="episode-picker-note">Estreno · {episode.air_date}</span>:
                  <button className="episode-picker-play" type="button" disabled={pending!==undefined} onClick={()=>void select(episode)}>
                    <Play size={14} fill="currentColor" aria-hidden="true"/>{pending===episode.id?"Buscando…":percent>0&&percent<100?"Continuar":"Reproducir"}
                  </button>}
              </div>
            </div>
          </div>
        </div>;
      })}
      {loaded&&windowStart+EPISODE_WINDOW<seasonEpisodes.length&&<button type="button" className="episode-picker-window"
        onClick={()=>setWindowStart(Math.min(Math.max(0,seasonEpisodes.length-EPISODE_WINDOW),windowStart+EPISODE_WINDOW))}>
        Mostrar siguientes episodios · {seasonEpisodes.length-windowStart-EPISODE_WINDOW} restantes
      </button>}
    </div>
  </div>;
}

