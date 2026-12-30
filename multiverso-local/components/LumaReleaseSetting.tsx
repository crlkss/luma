"use client";

import {useEffect, useRef, useState} from "react";
import {ArrowDownToLine, Check, RefreshCw, Sparkles} from "lucide-react";

import releaseNotes from "@/lib/luma/generated/release-notes.json";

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

export function useReleaseNotice(ready: boolean, canShow: boolean, automatic = true) {
  const [release, setRelease] = useState<ReleaseInfo>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const bridge = desktop();
    const request = bridge?.releaseInfo?.() ?? (document.documentElement.classList.contains("luma-android")
      ? fetch("/api/installed-release", {signal:controller.signal}).then(response => response.ok ? response.json() : undefined)
      : Promise.resolve({version:releaseNotes.latest,updatedAt:releaseNotes.updatedAt}));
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
  const version=release.version.replace(/-debug$/,"");
  const changes=(releaseNotes.versions as Record<string,string[]>)[version]??[];
  return <dialog ref={dialog} className="luma-release-notice" aria-labelledby="luma-release-heading" onCancel={event => {event.preventDefault();close();}}>
    <div className="release-heading">
      <img src="/prisma-mark.svg" alt="" width={30} height={30}/>
      <span>Luma {release.version}</span>
      <h2 id="luma-release-heading">Novedades de Luma</h2>
    </div>
    <ul>{changes.map(change => <li key={change}>
      <Check size={19} aria-hidden="true"/><div><p>{change}</p></div>
    </li>)}{!changes.length&&<li><Sparkles size={19} aria-hidden="true"/><div><p>Tienes instalada la versión {release.version}.</p></div></li>}</ul>
    <button type="button" className="btn primary" onClick={close} autoFocus>Continuar</button>
  </dialog>;
}
