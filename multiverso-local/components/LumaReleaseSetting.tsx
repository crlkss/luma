"use client";

import {useEffect, useRef, useState} from "react";
import {ArrowDownToLine, AudioLines, Check, LibraryBig, RefreshCw, Sparkles} from "lucide-react";

type ReleaseInfo = {version: string; updatedAt: string | null};
type UpdateState =
  | {status: "idle" | "checking" | "current" | "unavailable"}
  | {status: "available"; version: string; size?: number}
  | {status: "downloading"; version: string; size?: number; percent: number}
  | {status: "installing"; version: string}
  | {status: "error"; stage: "check" | "download"; version?: string};
type UpdateBridge = {
  releaseInfo?: () => Promise<ReleaseInfo>;
  updateStatus?: () => Promise<UpdateState>;
  checkForUpdate?: () => Promise<UpdateState>;
  installUpdate?: () => Promise<UpdateState>;
  onUpdateState?: (callback: (state: UpdateState) => void) => () => void;
};
const desktop = () => (window as Window & {multiversoDesktop?: UpdateBridge}).multiversoDesktop;

const notes = [
  {icon:LibraryBig, title:"Más bibliotecas", details:"Conecta tu servidor Plex y explora archivos de cine abierto."},
  {icon:AudioLines, title:"Pistas detectadas al reproducir", details:"Luma guarda la resolución, el códec y los idiomas detectados en tu perfil sincronizado."},
  {icon:Sparkles, title:"Novedades al entrar", details:"Después de actualizar, verás este resumen al abrir tu perfil."},
];

export function useReleaseNotice(ready: boolean, canShow: boolean, automatic = true) {
  const [release, setRelease] = useState<ReleaseInfo>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const bridge = desktop();
    const request = bridge?.releaseInfo?.() ?? (document.documentElement.classList.contains("luma-android")
      ? fetch("/api/installed-release", {signal:controller.signal}).then(response => response.ok ? response.json() : undefined)
      : Promise.resolve(undefined));
    void request.then(info => {if (!controller.signal.aborted) setRelease(info);}).catch(() => {});
    return () => controller.abort();
  }, [ready]);
  useEffect(() => {
    if (!automatic || !ready || !canShow || !release?.updatedAt) return;
    const key = "luma:seen-release";
    try {if (localStorage.getItem(key) === release.version) return;} catch {}
    const timer = window.setTimeout(() => {
      try {localStorage.setItem(key, release.version);} catch {}
      setOpen(true);
      window.dispatchEvent(new Event("luma:release-sound"));
    }, 420);
    return () => window.clearTimeout(timer);
  }, [ready, canShow, release, automatic]);
  return {release, open, setOpen};
}

export function useLumaUpdate() {
  const [state, setState] = useState<UpdateState>({status:"unavailable"});
  useEffect(() => {
    const bridge = desktop();
    if (!bridge?.updateStatus || !bridge.onUpdateState) return;
    let received = false;
    let mounted = true;
    const remove = bridge.onUpdateState(next => {
      received = true;
      setState(next);
    });
    void bridge.updateStatus().then(next => {
      if (mounted && !received) setState(next);
    }).catch(() => {});
    return () => { mounted = false; remove(); };
  }, []);
  const check = () => {
    void desktop()?.checkForUpdate?.().catch(() => setState({status:"error",stage:"check"}));
  };
  const install = () => {
    void desktop()?.installUpdate?.().catch(() => setState({status:"error",stage:"download"}));
  };
  return {state, check, install};
}

type LumaUpdate = ReturnType<typeof useLumaUpdate>;

export function LumaUpdatePrompt({update, visible}: {update: LumaUpdate; visible: boolean}) {
  const [dismissed, setDismissed] = useState<string>();
  const {state, install} = update;
  if (!visible || !("version" in state) || !state.version || state.version === dismissed) return null;
  const canInstall = state.status === "available" || state.status === "error";
  return <aside className="luma-update-prompt" aria-label="Actualización de Luma">
    <div className="luma-update-copy">
      <span className="luma-update-icon"><ArrowDownToLine size={19} aria-hidden="true"/></span>
      <div>
        <strong role="status">{state.status === "available" ? `Luma ${state.version} está disponible`
          : state.status === "error" ? "No se pudo preparar la actualización"
          : state.status === "installing" ? "Instalando y reiniciando Luma…"
          : `Descargando Luma ${state.version}…`}</strong>
        {state.status === "available" && <p>Luma se reabrirá al terminar.</p>}
      </div>
      {state.status === "downloading" && <span className="release-update-percent" aria-hidden="true">{state.percent}%</span>}
    </div>
    {state.status === "downloading" && <UpdateProgress percent={state.percent}/>}
    <div className="luma-update-actions">
      {state.status !== "installing" && <button type="button" className="btn secondary" onClick={() => setDismissed(state.version)}>
        {canInstall ? "Más tarde" : "Ocultar"}
      </button>}
      {canInstall && <button type="button" className="btn primary" onClick={install}>
        {state.status === "error" ? "Reintentar" : "Actualizar ahora"}
      </button>}
    </div>
  </aside>;
}

function UpdateProgress({percent}: {percent: number}) {
  return <div className="release-update-progress" role="progressbar" aria-label="Descargando actualización" aria-valuenow={percent}>
    <div style={{transform:`scaleX(${percent / 100})`}}/>
  </div>;
}

export default function LumaReleaseSetting({release, show, update}: {release?: ReleaseInfo; show: () => void; update: LumaUpdate}) {
  if (!release) return null;
  const date = release.updatedAt && new Date(release.updatedAt);
  const android = typeof document!=="undefined" && document.documentElement.classList.contains("luma-android");
  const {state, check, install} = update;
  const canInstall = state.status === "available" || (state.status === "error" && state.stage === "download" && Boolean(state.version));
  const working = state.status === "checking" || state.status === "downloading" || state.status === "installing";
  const message = state.status === "available" ? `Luma ${state.version} está disponible`
    : state.status === "current" ? "Tienes la última versión"
    : state.status === "checking" ? "Buscando actualizaciones…"
    : state.status === "downloading" ? `Descargando Luma ${state.version}…`
    : state.status === "installing" ? "Instalando y reiniciando Luma…"
    : state.status === "error" ? (state.stage === "check" ? "No se pudo buscar una actualización" : "No se pudo preparar la actualización")
    : undefined;
  return <div className="release-setting" data-update-state={state.status}>
    <div className="release-setting-installed">
      <div className="luma-update-copy">
        <span className="luma-update-icon"><img src="/prisma-mark.svg" alt="" width={19} height={19}/></span>
        <div><strong>Luma {release.version}</strong>
          {date && <p>Actualizado el <time dateTime={date.toISOString()}>{new Intl.DateTimeFormat("es-MX", {dateStyle:"long"}).format(date)}</time></p>}
        </div>
      </div>
      <button type="button" className="btn secondary" onClick={show}><Sparkles size={15}/> Ver novedades</button>
    </div>
    {android && <div className="release-update-controls">
      <button type="button" className="btn secondary"
        onClick={()=>window.dispatchEvent(new Event("luma:check-android-update"))}>
        <RefreshCw size={16}/> Buscar actualizaciones
      </button>
    </div>}
    {state.status !== "unavailable" && <div className="release-update-controls">
      <div className="release-update-status">
        <strong role="status">{message || "Actualizaciones"}</strong>
        {state.status === "available" && <p>{state.size ? `${Math.round(state.size / 1024 ** 2)} MB · ` : ""}Luma se reabrirá al terminar.</p>}
      </div>
      {canInstall ? <button type="button" className="btn primary" onClick={install}>
        <ArrowDownToLine size={16}/>{state.status === "error" ? "Reintentar" : "Actualizar ahora"}
      </button> : !working && <button type="button" className="btn secondary" onClick={check}>
        {state.status === "current" ? <Check size={16}/> : <RefreshCw size={16}/>}
        {state.status === "error" ? "Reintentar" : "Buscar actualizaciones"}
      </button>}
      {state.status === "downloading" && <>
        <span className="release-update-percent" aria-hidden="true">{state.percent}%</span>
        <UpdateProgress percent={state.percent}/>
      </>}
    </div>}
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
  const pluginRelease = release.version === "1.0.5";
  const addonRelease = /^1\.0\.4(?:-debug)?$/.test(release.version);
  const updaterRelease = /^1\.0\.3(?:-debug)?$/.test(release.version);
  const subtitleRelease = /^1\.0\.2(?:-debug)?$/.test(release.version);
  const revisedNotice = /^1\.0\.1(?:-debug)?$/.test(release.version);
  const current = /^(?:1\.0\.0(?:-debug)?|.*(?:\.74\.14|android\.18)(?:-debug)?)$/.test(release.version);
  const changes = /^1\.0\.2[01](?:-debug)?$/.test(release.version) ? [
    {icon:ArrowDownToLine,title:"Actualizaciones dentro de Luma",details:"Descarga la próxima versión en Ajustes y confirma la instalación en Android o Fire TV."},
  ] : television && /^1\.0\.14(?:-debug)?$/.test(release.version) ? [
    {icon:Sparkles,title:"Una portada por cada paso del mando",details:"La selección resalta y abre la ficha del título."},
    {icon:LibraryBig,title:"Diagnóstico de TV",details:"Puedes consultar un reporte local desde el selector de perfiles o Ajustes."},
  ] : pluginRelease ? [
    {icon:LibraryBig,title:"Plugins Nuvio en Windows",details:"Los cuatro repositorios de Fuentes están activos y aportan enlaces cuando sus plugins son compatibles."},
  ] : addonRelease ? [
    {icon:LibraryBig,title:"Complementos organizados",details:"Stremio y Nuvio tienen menús plegables en Fuentes. Los complementos HTTPS activos se consultan al reproducir desde el catálogo."},
  ] : updaterRelease ? [
    {icon:ArrowDownToLine,title:"Actualiza desde Luma",details:"Instala las próximas versiones de Windows en un clic, con progreso visible en Ajustes y en la barra de tareas."},
  ] : subtitleRelease ? [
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
