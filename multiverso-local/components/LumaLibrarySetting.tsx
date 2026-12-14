import coverage from "../media-library/coverage.json";
import {useEffect, useState, type FormEvent} from "react";
import {ExternalLink, Link2} from "lucide-react";
import type {Progress} from "@/lib/types";

const number = new Intl.NumberFormat("es-MX");
const dateFormat = new Intl.DateTimeFormat("es-MX", {dateStyle: "long", timeZone: "UTC"});

function PlexSetting() {
  const [connected, setConnected] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/plex-library", {signal:abort.signal}).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!abort.signal.aborted) setConnected(data.connected === true);
    }).catch(() => {if (!abort.signal.aborted) setMessage("No se pudo consultar la conexión con Plex.");});
    return () => abort.abort();
  }, []);

  async function update(data: object) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/plex-library", {method:"POST", headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Plex no respondió.");
      setConnected(result.connected === true);
      setMessage(result.connected ? "Plex conectado." : "Plex desconectado.");
      window.dispatchEvent(new Event("luma:library-changed"));
    } catch (error) {setMessage(error instanceof Error ? error.message : "No se pudo guardar Plex.");}
    finally {setBusy(false);}
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    void update({server:form.get("server"),token:form.get("token")});
  }

  return <section className="library-plex" aria-labelledby="library-plex-heading">
    <h3 id="library-plex-heading"><Link2 size={18}/> Biblioteca Plex</h3>
    <p className="muted">Conecta un servidor propio o una biblioteca que ya te compartieron. Luma busca películas y episodios al reproducir.</p>
    {connected===true && <button type="button" className="btn secondary" disabled={busy} onClick={()=>void update({disconnect:true})}>Desconectar Plex</button>}
    {connected===false && <form onSubmit={connect}>
      <label>Dirección del servidor<input name="server" type="url" placeholder="https://plex.ejemplo.net" maxLength={300} required/></label>
      <label>Token de Plex<input name="token" type="password" autoComplete="off" minLength={8} maxLength={128} required/></label>
      <button type="submit" className="btn secondary" disabled={busy}>{busy?"Conectando…":"Conectar Plex"}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}

const archives = [
  {name:"Retina Latina", summary:"Cine latinoamericano en sus idiomas originales", url:"https://www.retinalatina.org/"},
  {name:"Filmoteca UNAM", summary:"Películas y documentales del acervo mexicano", url:"https://cineenlinea.filmoteca.unam.mx/"},
  {name:"Internet Archive", summary:"Cine y televisión de archivos comunitarios", url:"https://archive.org/details/moviesandfilms"},
  {name:"Blender Video", summary:"Animación de los creadores, alojada en PeerTube", url:"https://video.blender.org/"},
];

export default function LumaLibrarySetting({progress,web=false}: {progress: readonly Progress[];web?:boolean}) {
  const total = coverage.movies.total + coverage.series.total;
  const covered = coverage.movies.covered + coverage.series.covered;
  const date = dateFormat.format(new Date(`${coverage.date}T00:00:00Z`));
  const observed = new Set(progress.filter(item=>item.playback).map(item=>item.key)).size;
  return <>
    <h3>Cobertura del catálogo</h3>
    <div className="settings-summary library-summary">
      <div><strong>{number.format(total)}</strong><span>Títulos indexados</span></div>
      <div><strong>{number.format(covered)}</strong><span>Con vídeo en Biblioteca HTTPS</span></div>
      <div><strong>{number.format(total - covered)}</strong><span>Por cubrir en Biblioteca HTTPS</span></div>
    </div>
    <p className="muted">
      Películas con vídeo: {number.format(coverage.movies.covered)} de {number.format(coverage.movies.total)}.
      {" "}Series con al menos un episodio: {number.format(coverage.series.covered)} de {number.format(coverage.series.total)}.
      {" "}Episodios indexados con vídeo: {number.format(coverage.episodes)}.
    </p>
    <p className="muted">Datos de TMDB del {date}. El anime cuenta como película o serie según su formato.
      Las demás fuentes se consultan al reproducir.</p>
    <h3>Metadatos de reproducción</h3>
    <p className="muted">{number.format(observed)} películas o episodios con datos técnicos en este perfil. Si tu perfil está sincronizado, los datos se guardan con tu progreso.</p>
    {!web&&<PlexSetting/>}
    <h3>Archivos y redes comunitarias</h3>
    <div className="library-archives">
      {archives.map(archive=><a key={archive.name} href={archive.url} target="_blank" rel="noopener noreferrer">
        <span><strong>{archive.name}</strong><small>{archive.summary}</small></span><ExternalLink size={16} aria-hidden="true"/>
      </a>)}
    </div>
  </>;
}
