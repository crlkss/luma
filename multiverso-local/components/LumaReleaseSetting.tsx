"use client";

import {useEffect, useRef, useState} from "react";
import {AudioLines, LibraryBig, Sparkles} from "lucide-react";

type ReleaseInfo = {version: string; updatedAt: string | null};

const notes = [
  {icon:LibraryBig, title:"Más bibliotecas", details:"Conecta tu servidor Plex y explora archivos de cine abierto."},
  {icon:AudioLines, title:"Pistas detectadas al reproducir", details:"Luma guarda la resolución, el códec y los idiomas detectados en tu perfil sincronizado."},
  {icon:Sparkles, title:"Novedades al entrar", details:"Después de actualizar, verás este resumen al abrir tu perfil."},
];

export function useReleaseNotice(ready: boolean, canShow: boolean) {
  const [release, setRelease] = useState<ReleaseInfo>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const bridge = (window as Window & {multiversoDesktop?: {releaseInfo?: () => Promise<ReleaseInfo>}}).multiversoDesktop;
    const request = bridge?.releaseInfo?.() ?? (document.documentElement.classList.contains("luma-android")
      ? fetch("/api/installed-release", {signal:controller.signal}).then(response => response.ok ? response.json() : undefined)
      : Promise.resolve(undefined));
    void request.then(info => {if (!controller.signal.aborted) setRelease(info);}).catch(() => {});
    return () => controller.abort();
  }, [ready]);
  useEffect(() => {
    if (!ready || !canShow || !release?.updatedAt) return;
    const key = "luma:seen-release";
    try {if (localStorage.getItem(key) === release.version) return;} catch {}
    const timer = window.setTimeout(() => {
      try {localStorage.setItem(key, release.version);} catch {}
      setOpen(true);
      window.dispatchEvent(new Event("luma:release-sound"));
    }, 420);
    return () => window.clearTimeout(timer);
  }, [ready, canShow, release]);
  return {release, open, setOpen};
}

export default function LumaReleaseSetting({release, show}: {release?: ReleaseInfo; show: () => void}) {
  const [status,setStatus] = useState("");
  const [checking,setChecking] = useState(false);
  const bridge = typeof window === "undefined" ? undefined : (window as Window & {
    multiversoDesktop?: {checkForUpdate?: () => Promise<{status:string;version?:string}>};
  }).multiversoDesktop;
  if (!release) return null;
  const date = release.updatedAt && new Date(release.updatedAt);
  return <div className="release-setting">
    <p className="muted"><strong>Luma {release.version}</strong>
      {date && <> · Actualizado el <time dateTime={date.toISOString()}>{new Intl.DateTimeFormat("es-MX", {dateStyle:"long"}).format(date)}</time></>}
    </p>
    <button type="button" className="btn secondary" onClick={show}><Sparkles size={16}/> Ver novedades</button>
    {bridge?.checkForUpdate && <button type="button" className="btn secondary" disabled={checking} onClick={async()=>{
      setChecking(true);
      setStatus("");
      try {
        const result=await bridge.checkForUpdate?.();
        setStatus(result?.status==="current" ? "Tienes la última versión." :
          result?.status==="available" ? `Luma ${result.version} está disponible.` :
          result?.status==="busy" ? "Ya se está comprobando una actualización." : "No se pudo comprobar. Inténtalo de nuevo.");
      } catch { setStatus("No se pudo comprobar. Inténtalo de nuevo."); }
      finally { setChecking(false); }
    }}>{checking?"Buscando…":"Buscar actualizaciones"}</button>}
    {status && <p className="muted" role="status">{status}</p>}
  </div>;
}

export function LumaReleaseNotice({release, close}: {release: ReleaseInfo; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {if (node?.open) node.close();};
  }, []);
  const television = typeof document !== "undefined" && document.documentElement.classList.contains("luma-tv");
  const subtitleRelease = /^1\.0\.2(?:-debug)?$/.test(release.version);
  const revisedNotice = /^1\.0\.1(?:-debug)?$/.test(release.version);
  const current = /^(?:1\.0\.0(?:-debug)?|.*(?:\.74\.14|android\.18)(?:-debug)?)$/.test(release.version);
  const changes = subtitleRelease ? [
    {icon:AudioLines,title:"SubSense",details:"Hay más pistas externas en el menú de subtítulos."},
    ...(television?[{icon:LibraryBig,title:"Portada más ligera",details:"El título destacado ocupa menos espacio en la pantalla de TV."}]:[]),
  ] : revisedNotice ? [
    {icon:LibraryBig,title:"Complementos Nuvio por HTTPS",details:"Puedes añadir complementos compatibles y consultar sus manifiestos desde Ajustes → Fuentes."},
    ...(television?[{icon:AudioLines,title:"Menús de Luma en TV",details:"Inicio, perfiles y ajustes comparten el diseño de Android y están adaptados al mando."}]:[]),
  ] : current ? notes : [
    {icon:LibraryBig, title:"Biblioteca HTTPS", details:"Consulta la cobertura del catálogo en Ajustes → La biblioteca."},
    {icon:AudioLines, title:"Fuentes más rápidas", details:"La búsqueda muestra opciones conforme responden tus conectores."},
  ];
  return <dialog ref={dialog} className="luma-release-notice" aria-labelledby="luma-release-heading" onCancel={event => {event.preventDefault();close();}}>
    <div className="release-heading">
      <img src="/prisma-mark.svg" alt="" width={30} height={30}/>
      <span>Luma {release.version}</span>
      <h2 id="luma-release-heading">Novedades de Luma</h2>
    </div>
    <ul>{changes.map(({icon:Icon,title,details}) => <li key={title}>
      <Icon size={19} aria-hidden="true"/><div><strong>{title}</strong><p>{details}</p></div>
    </li>)}</ul>
    <button type="button" className="btn primary" onClick={close} autoFocus>Continuar</button>
  </dialog>;
}
