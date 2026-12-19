import {Check,ChevronRight,Info,Play,Plus} from "lucide-react";
import {mediaKey,type Media,type Progress} from "@/lib/types";
import {isFinished} from "@/lib/watch-progress";
import {Artwork} from "../Primitives";
import CoverTitle from "../experiences/CoverTitle";
import {ContinuePreview} from "../PrismaPreview";

type Props={
  records:Progress[];
  previewEnabled:boolean;
  television:boolean;
  saved:ReadonlySet<string>;
  onOpen:(media:Media)=>void;
  onContinue:(record:Progress)=>void;
  onSave:(media:Media)=>void;
  onShowHistory:()=>void;
};

export default function ContinueWatching({records,previewEnabled,television,saved,onOpen,onContinue,onSave,onShowHistory}:Props){
  if(!records.length)return null;
  return (
    <section className="home-continue" aria-labelledby="home-continue-title">
      <header>
        <h2 id="home-continue-title">Continuar viendo</h2>
        <button onClick={onShowHistory}>Ver todo <ChevronRight size={14}/></button>
      </header>
      <ul>
        {records.map(record=>{
          const {media}=record;
          const season=record.season??record.key.split(":")[2];
          const episode=record.episode??record.key.split(":")[3];
          const finished=isFinished(record,media.type);
          const remaining=Math.ceil(Math.max(0,record.duration-record.seconds)/60);
          const label=episode?`T${season} · E${episode}`:media.type==="movie"?"Película":"Serie";
          const resume=()=>void onContinue(record);
          return <li key={mediaKey(media)}>
            <article className="continue-card">
              <ContinuePreview media={media} enabled={previewEnabled}>
              <button className="continue-cover" data-tv-key={television?mediaKey(media):undefined} onClick={television?()=>void onOpen(media):resume}
                aria-label={`${television?"Ver ficha de":finished?"Siguiente episodio de":"Continuar"} ${media.title}`}>
                <Artwork src={media.backdrop||media.poster}/>
                {!television&&<CoverTitle media={media} enabled/>}
                <progress aria-label="Progreso" max={Math.max(1,record.duration)}
                  value={Math.min(record.seconds,Math.max(1,record.duration))}/>
              </button>
              </ContinuePreview>
              <div className="continue-caption">
                <strong title={media.title}>{media.title}</strong>
                <small>{label}{finished?" · Visto":remaining?` · Quedan ${remaining} min`:""}</small>
              </div>
              {!television&&<div className="continue-actions">
                <button type="button" className="continue-play" onClick={resume} aria-label={`Continuar ${media.title}`}>
                  <Play size={14} fill="currentColor"/> {finished?"Siguiente":"Continuar"}
                </button>
                <button type="button" onClick={()=>void onOpen(media)} aria-label={`Información de ${media.title}`} title="Más información"><Info size={16}/></button>
                <button type="button" onClick={()=>void onSave(media)} aria-label={saved.has(mediaKey(media))?"Quitar de Mi lista":"Guardar en Mi lista"}
                  aria-pressed={saved.has(mediaKey(media))} title={saved.has(mediaKey(media))?"Quitar de Mi lista":"Guardar en Mi lista"}>
                  {saved.has(mediaKey(media))?<Check size={16}/>:<Plus size={16}/>}
                </button>
              </div>}
            </article>
          </li>;
        })}
      </ul>
    </section>
  );
}
