"use client";
import { useEffect, useState } from "react";

type Status = { available: boolean; enabled: boolean; connected: boolean };
type Bridge = {
  status: () => Promise<Status>;
  setEnabled: (enabled: boolean) => Promise<Status>;
  setSection: (section: string | null) => Promise<void>;
};

function getBridge() {
  return (window as Window & { multiversoDesktop?: { discord?: Bridge } }).multiversoDesktop?.discord;
}

export function useLumaDiscord(section: string | null) {
  useEffect(() => { void getBridge()?.setSection(section).catch(() => {}); }, [section]);
}

export function LumaDiscordSetting() {
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const bridge = getBridge();
    if (!bridge || pending) return;
    let active = true;
    const update = async () => {
      const state = await bridge.status().catch(() => undefined);
      if (active && state) setStatus(state);
    };
    void update();
    const timer = setInterval(update, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [pending]);

  if (!status?.available) return null;
  return <label className="prisma-sound-setting">
    <span>
      <strong>Actividad de Luma en Discord</strong>
      <small>Comparte la sección que usas y, al reproducir, el título y episodio con quienes puedan ver tu actividad.</small>
      <small role="status">{error ? "No se pudo guardar el ajuste." : status.enabled ?
        status.connected ? "Conectado a Discord" : "Esperando a Discord de escritorio…" : "Desactivado"}</small>
    </span>
    <input type="checkbox" checked={status.enabled} disabled={pending} onChange={async event => {
      const enabled = event.currentTarget.checked;
      setPending(true);
      setError(false);
      try { setStatus(await getBridge()!.setEnabled(enabled)); }
      catch { setError(true); }
      finally { setPending(false); }
    }}/>
  </label>;
}
