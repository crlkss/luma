"use client";

import { ArrowUpRight, Check, Layers3, Link2, Play, Tv } from "lucide-react";
import type { ProviderConfig } from "@/lib/types";

import {nuveRecommendations} from "@/lib/stremio-presets";

const icons=[Play,Layers3,Tv];
const recommendations=nuveRecommendations.map((entry,index)=>({...entry,icon:icons[index]}));

export default function SetupGuide({ providers, onClose, onConfigure }: {
  providers: ProviderConfig[];
  onClose: () => void;
  onConfigure: (provider: ProviderConfig) => void;
}) {
  return <div className="prisma-setup">
    <p className="prisma-setup-intro">Conecta una cuenta de Nuve para reproducir desde los servicios disponibles en tu plan. Puedes hacerlo ahora o desde Ajustes.</p>
    <ul className="prisma-setup-list">
      {recommendations.map(entry => {
        const provider = providers.find(item => item.builtin && item.name === entry.name);
        const website=provider?.configureUrl;
        const active = !!(provider?.enabled && provider.url);
        return <li key={entry.name}>
          <span className="prisma-setup-icon"><entry.icon size={18} aria-hidden="true"/></span>
          <div className="prisma-setup-copy">
            <h3>{website ? <a href={website} target="_blank" rel="noreferrer" aria-label={`Abrir sitio de ${entry.name}`}>
              {entry.label} <ArrowUpRight size={13} aria-hidden="true"/>
            </a> : entry.label}</h3>
            <p>{entry.description}</p>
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
