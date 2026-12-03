"use client";

import { ArrowUpRight, Check, Film, Layers3, Link2, Play, Tv, WandSparkles } from "lucide-react";
import type { ProviderConfig } from "@/lib/types";

const recommendations = [
  { name: "Addon LATAM", icon: Film, step: "Inicia sesión con Google y copia tu enlace personal." },
  { name: "Nuve+", icon: Tv, step: "Crea tu cuenta, verifica el correo y copia el enlace de Nuve+." },
  { name: "PenguPlay · HTTP", icon: Play, step: "Pulsa «Install PenguPlay», inicia sesión y copia tu enlace." },
  { name: "LiteAIO", icon: Layers3, step: "Configura tus fuentes y copia el enlace en «Install»." },
  { name: "CineHack · TorBox", icon: Film, step: "Con TorBox Essential o superior, genera y copia tu enlace de Stremio." },
  { name: "AnimeLatam", icon: WandSparkles, step: "Pega un enlace vigente si su versión pública no responde.",
    site: "https://github.com/bruizr/AnimeLatam#instalar-en-stremio" },
] as const;

export default function SetupGuide({ providers, onClose, onConfigure }: {
  providers: ProviderConfig[];
  onClose: () => void;
  onConfigure: (provider: ProviderConfig) => void;
}) {
  return <div className="prisma-setup">
    <p className="prisma-setup-intro">Luma ya está listo. Si quieres más opciones de reproducción, puedes añadir estos complementos externos.</p>
    <ul className="prisma-setup-list">
      {recommendations.map(entry => {
        const provider = providers.find(item => item.builtin && item.name === entry.name);
        const website = "site" in entry ? entry.site : provider?.configureUrl;
        const active = !!(provider?.enabled && provider.url);
        return <li key={entry.name}>
          <span className="prisma-setup-icon"><entry.icon size={18} aria-hidden="true"/></span>
          <div className="prisma-setup-copy">
            <h3>{website ? <a href={website} target="_blank" rel="noreferrer" aria-label={`Abrir sitio de ${entry.name}`}>
              {entry.name} <ArrowUpRight size={13} aria-hidden="true"/>
            </a> : entry.name}</h3>
            <p>{entry.step}</p>
          </div>
          {active ? <span className="prisma-setup-active"><Check size={15} aria-hidden="true"/> Activo</span>
            : provider && <button type="button" className="prisma-setup-connect" onClick={()=>onConfigure(provider)}
                aria-label={`Añadir enlace de ${entry.name}`}><Link2 size={15} aria-hidden="true"/> Añadir enlace</button>}
        </li>;
      })}
    </ul>
    <footer className="prisma-setup-footer">
      <button className="primary" type="button" onClick={onClose} autoFocus>Continuar a Luma</button>
    </footer>
  </div>;
}
