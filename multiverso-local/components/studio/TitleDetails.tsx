import {Check,CheckCircle2,Link2,Play,Plus,Send,UsersRound,EyeOff,Eye,Ellipsis} from "lucide-react";
import {episodeImage,mediaKey,type Episode,type Media,type Progress} from "@/lib/types";
import {isFinished} from "@/lib/watch-progress";
import {episodeHasAired} from "../episode-refresh";
import {clockTime} from "../experiences/InfiniteRows";
import CoverTitle from "../experiences/CoverTitle";
import MenuSelect from "../MenuSelect";
import {Artwork} from "../Primitives";
import {DetailPreview} from "../PrismaPreview";
import Modal from "./Modal";
import DownloadButton from "./DownloadPanel";
import {supportsOfflineDownloads} from "./offline-client";
import type {Theme} from "./SettingsModal";

type Props={
  details:Media;
  profile:string;
  theme:Theme;
  openingRect?:DOMRect;
  television:boolean;
  showPreview:boolean;
  close:()=>void;
  playback:{busy:boolean;hasProgress:boolean;play:()=>void;errors:string[];key:string;openSettings:()=>void};
  watchlist:{saved:boolean;toggle:()=>void};
  recommendation?:{hidden:boolean;toggle:()=>void};
  room:{available:boolean;creating:boolean;picking:boolean;toggle:()=>void};
  episodeList:{
    items:Episode[];season:number;setSeason:(season:number)=>void;
    windowStart:number;setWindowStart:(start:number)=>void;
    loading:boolean;error:string;progress:Progress[];
    prepare:(episode:Episode)=>void;cancelPrepare:()=>void;
    play:(episode:Episode)=>void;markWatched:(episode:Episode,record?:Progress)=>void;share?:(episode:Episode)=>void;
  };
};

export default function TitleDetails({details,profile,theme,openingRect,television,showPreview,close,playback,watchlist,recommendation,room,episodeList}:Props){
  const episodes=episodeList.items;

  function toggleRoom(){
    room.toggle();
    if(details.type!=="tv"||room.picking)return;
    requestAnimationFrame(()=>{
      const episodes=document.getElementById("party-episode-picker");
      const dialog=episodes?.closest("dialog");
      if(!episodes||!dialog)return;
      const section=episodes.getBoundingClientRect(),viewport=dialog.getBoundingClientRect();
      if(section.top>=viewport.top&&section.top<viewport.bottom-100)return;
      dialog.scrollTo({top:dialog.scrollTop+section.top-viewport.top-72,
        behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
    });
  }

  return (
    <Modal theme={theme} title={details.title} openingRect={openingRect} close={close}
      wide
    >
      <div
        className={`detail detail-${theme}`}
      >
        <div className="detail-art">
          <Artwork src={details.backdrop||details.poster} eager />
          {showPreview&&<DetailPreview media={details}/>}
          <div className="detail-art-shade"/>
          <h2>{theme==="prisma"?<CoverTitle key={mediaKey(details)} media={details} enabled/>:details.title}</h2>
        </div>
        <div className="detail-body">
          <div className="detail-meta">
            {details.year}{" "}
            <span>{details.type === "tv" ? "Serie" : "Película"}</span>
            {Number.isFinite(details.rating)&&<span>★ {details.rating.toFixed(1)}</span>}
          </div>
          <p>{details.overview}</p>
          {(details.metadataSource==="tvdb"||episodes.some(episode=>episode.metadataSource==="tvdb"))&&
            <small className="tvdb-credit">Metadatos de <a href="https://thetvdb.com/" target="_blank" rel="noreferrer">TheTVDB</a></small>}
          <div className="detail-actions">
            <button
              className="primary detail-play"
              data-tv-initial={television?"":undefined}
              disabled={playback.busy}
              onClick={playback.play}
            >
              <Play size={19} fill={television?"currentColor":"none"}/>{" "}
              {playback.hasProgress ? "Continuar viendo" : "Reproducir"}
            </button>
            <button className="secondary" onClick={watchlist.toggle}>
              {watchlist.saved ? (
                <Check size={18} />
              ) : (
                <Plus size={18} />
              )}{" "}
              Mi lista
            </button>
            {room.available&&<button className="secondary" disabled={playback.busy||room.creating}
              aria-pressed={details.type==="tv"?room.picking:undefined}
              onClick={toggleRoom}>
              <UsersRound size={17}/> Ver juntos
            </button>}
            {!television&&supportsOfflineDownloads()&&details.type==="movie"&&<DownloadButton key={mediaKey(details)} media={details} profile={profile}/>}
            {recommendation&&<button type="button" className="secondary detail-recommendation-action" aria-pressed={recommendation.hidden} onClick={recommendation.toggle}>
              {recommendation.hidden?<Eye size={18}/>:<EyeOff size={18}/>}
              {recommendation.hidden?"Volver a mostrar":"No me interesa"}
            </button>}
          </div>

          {(details.cast?.length || details.directors?.length) ? <details className="detail-credits"><summary>Reparto y equipo</summary>{details.cast?.length ? <p><strong>Reparto:</strong> {details.cast.join(", ")}</p> : null}{details.directors?.length ? <p><strong>Dirección:</strong> {details.directors.join(", ")}</p> : null}</details> : null}
          {details.type === "tv" && (
            <div className="episodes" id="party-episode-picker">
              <div>
                <h3>{room.picking?"Elige un episodio para la sala":"Episodios"}</h3>
                <MenuSelect variant="season" label="Temporada" value={episodeList.season} onChange={value=>episodeList.setSeason(Number(value))}
                  options={(details.seasons?.length?details.seasons:[{season_number:1,name:"Temporada 1"}])
                    .map(item=>({value:item.season_number,label:item.name||`Temporada ${item.season_number}`}))}/>
              </div>
              {episodeList.windowStart>0&&<button type="button" className="episode-window-control"
                onClick={()=>episodeList.setWindowStart(Math.max(0,episodeList.windowStart-40))}>Mostrar episodios anteriores</button>}
              {episodes.slice(episodeList.windowStart,episodeList.windowStart+40).map((ep) => {
                const aired=episodeHasAired(ep);
                const inPartyPicker=room.picking;
                const record=episodeList.progress.find(p=>p.key===mediaKey(details,ep.season_number,ep.episode_number));
                const watched=!!record&&isFinished(record,"tv");
                return (
                <div className="social-episode-row" key={ep.id}>
                <button
                  className="episode"
                  key={ep.id}
                  disabled={room.creating||!aired}
                  onPointerEnter={()=>episodeList.prepare(ep)}
                  onPointerLeave={episodeList.cancelPrepare}
                  onFocus={()=>episodeList.prepare(ep)}
                  onBlur={episodeList.cancelPrepare}
                  onClick={()=>episodeList.play(ep)}
                >
                  <span>{ep.episode_number}{!aired&&<small> · {ep.air_date}</small>}</span>
                  <Artwork
                    src={episodeImage(ep)}
                  />
                  <div>
                    <strong>{ep.name}</strong>
                    <p>{ep.overview}</p>
                    {record&&!watched&&<span className="episode-progress">{`Continuar en ${clockTime(record.seconds)} / ${clockTime(record.duration)}`}<progress max={record.duration} value={record.seconds} aria-label={`Progreso del episodio ${ep.episode_number}`}/></span>}
                  </div>
                  {room.picking?<UsersRound size={18}/>:<Play size={18}/>}
                </button>
                {aired&&!inPartyPicker&&<details className="episode-actions-menu" onToggle={event=>{if(event.currentTarget.open)event.currentTarget.closest(".episodes")?.querySelectorAll<HTMLDetailsElement>(".episode-actions-menu[open]").forEach(menu=>{if(menu!==event.currentTarget)menu.open=false;});}}>
                  <summary aria-label={`Opciones del episodio ${ep.episode_number}`} title="Más opciones"><Ellipsis size={22}/></summary>
                  <div className="episode-actions-popover">
                    {!television&&supportsOfflineDownloads()&&<DownloadButton media={details} episode={ep} profile={profile} withLabel/>}
                    <button className="episode-menu-action" type="button" disabled={watched} onClick={event=>{episodeList.markWatched(ep,record);event.currentTarget.closest("details")?.removeAttribute("open");}}>{watched?<CheckCircle2 size={18}/>:<Check size={18}/>}<span>{watched?"Visto":"Marcar como visto"}</span></button>
                    {room.available&&episodeList.share&&<button className="episode-menu-action" type="button" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");episodeList.share?.(ep);}}><Send size={18}/><span>Compartir</span></button>}
                  </div>
                </details>}
                </div>
              );})}
              {episodeList.windowStart+40<episodes.length&&<button type="button" className="episode-window-control"
                onClick={()=>episodeList.setWindowStart(Math.min(Math.max(0,episodes.length-40),episodeList.windowStart+40))}>
                Mostrar siguientes episodios · {episodes.length-episodeList.windowStart-40} restantes
              </button>}
              {episodeList.loading&&<p role="status" className="muted">Cargando episodios…</p>}
              {episodeList.error&&!episodeList.loading&&<p role="alert" className="muted">{episodeList.error}</p>}
              {!episodes.length && !episodeList.loading && !episodeList.error && (
                <p className="muted">
                  No hay episodios disponibles para esta temporada.
                </p>
              )}
            </div>
          )}
          {playback.errors.length > 0 && (
            <div className="source-empty">
              {playback.errors.map((s, i) => (
                <p key={i}>{s}</p>
              ))}
              <code>{playback.key || mediaKey(details)}</code>
              <button
                className="secondary"
                onClick={playback.openSettings}
              >
                <Link2 size={17} /> Configurar fuentes
              </button>
            </div>
          )}
          <small className="muted">
            Clave de catálogo: {mediaKey(details)} · Los metadatos no
            incluyen derechos de reproducción.
          </small>
        </div>
      </div>
    </Modal>

  );
}
