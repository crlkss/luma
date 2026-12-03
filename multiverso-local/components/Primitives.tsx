"use client";

import { useRef } from "react";

import {
  ChevronLeft,
  ChevronRight,
  Play,
  Plus,
  Info,
  Check,
  Film,
} from "lucide-react";

import { Media, Platform, Progress } from "@/lib/types";

export function Artwork({
  src,
  alt = "",
  className = "",
  eager = false,
  onLoad,
  onError,
}: {
  src: string;
  alt?: string;
  className?: string;
  eager?: boolean;
  onLoad?: () => void;
  onError?: () => void;
}) {
  return src ? (
    <img
      className={className}
      src={src}
      alt={alt}
      loading={eager?"eager":"lazy"}
      fetchPriority={eager?"high":"auto"}
      decoding="async"
      onLoad={onLoad}
      onError={(e) => {
        e.currentTarget.style.visibility = "hidden";
        onError?.();
      }}
    />
  ) : (
    <div className={`empty-art ${className}`}>
      <Film />
    </div>
  );
}

export type ViewProps = {
  platform?: Platform;
  demo?: boolean;
  progress?: Progress[];
  resume?: (record: Progress) => void;
  items: Media[];
  filter: string;
  setFilter: (x: string) => void;
  open: (m: Media) => void;
  play: (m: Media) => void;
  save: (m: Media) => void;
  saved: Set<string>;
  hero: number;
  setHero: (i: number) => void;
  search?: string;
  setSearch?: (s:string) => void;
  showProfile?: () => void;
  showLibrary?: () => void;
  profileName?: string;
};

export function Brand({ platform }: { platform: Platform }) {
  return (
    <span className={`brand brand-${platform}`}>
      {platform === "netflix" ? (
        "NETFLIX"
      ) : platform === "disney" ? (
        "Disney+"
      ) : platform === "prime" ? (
        "prime video"
      ) : platform === "hbo" ? (
        <>
          <b>HBO</b> max
        </>
      ) : (
        "Paramount+"
      )}
    </span>
  );
}

export function Shelf({
  title,
  items,
  onOpen,
  poster = false,
  ranked = false,
  subtitle,
}: {
  title: string;
  items: Media[];
  onOpen: (m: Media) => void;
  poster?: boolean;
  ranked?: boolean;
  subtitle?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <section
      className={`shelf ${poster ? "posters" : ""} ${ranked ? "ranked" : ""}`}
    >
      <div className="shelf-heading">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="shelf-arrows">
          <button
            aria-label={`Anterior: ${title}`}
            onClick={() =>
              ref.current?.scrollBy({ left: -650, behavior: "smooth" })
            }
          >
            <ChevronLeft size={19} />
          </button>
          <button
            aria-label={`Siguiente: ${title}`}
            onClick={() =>
              ref.current?.scrollBy({ left: 650, behavior: "smooth" })
            }
          >
            <ChevronRight size={19} />
          </button>
        </div>
      </div>
      <div ref={ref} className="shelf-track">
        {items.map((m, i) => (
          <button
            key={`${m.type}-${m.id}`}
            className="media-card"
            onClick={() => onOpen(m)}
          >
            {ranked && <span className="rank">{i + 1}</span>}
            <div className="card-picture">
              <Artwork src={poster ? m.poster : m.backdrop} alt={m.title} />
              <span className="card-play">
                <Play size={24} fill="currentColor" />
              </span>
            </div>
            <div className="card-caption">
              <strong>{m.title}</strong>
              <span>
                {m.year} · {m.type === "tv" ? "Serie" : "Película"}
              </span>
            </div>
          </button>
        ))}
      </div>
      {!items.length && (
        <div className="empty-state">
          Todavía no hay títulos en esta sección.
        </div>
      )}
    </section>
  );
}

export function Hero({
  item,
  onOpen,
  onPlay,
  onSave,
  saved = false,
  children,
}: {
  item: Media;
  onOpen: () => void;
  onPlay: () => void;
  onSave: () => void;
  saved?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section className="hero">
      <Artwork src={item.backdrop} className="hero-image" />
      <div className="hero-shade" />
      <div className="hero-content">
        {children}
        <h1>{item.title}</h1>
        <div className="hero-meta">
          <span>{item.year}</span>
          <span>{item.type === "tv" ? "Serie" : "Película"}</span>
          <span className="quality-tag">HD</span>
          <span>★ {item.rating.toFixed(1)}</span>
        </div>
        <p>{item.overview}</p>
        <div className="hero-actions">
          <button className="primary" onClick={onPlay}>
            <Play size={22} fill="currentColor" /> Reproducir
          </button>
          <button className="secondary" onClick={onOpen}>
            <Info size={21} /> Más información
          </button>
          <button
            className="round"
            aria-label={saved ? "Quitar de Mi lista" : "Agregar a Mi lista"}
            onClick={onSave}
          >
            {saved ? <Check /> : <Plus />}
          </button>
        </div>
      </div>
    </section>
  );
}

export function FilterNav({
  labels,
  value,
  onChange,
}: {
  labels: string[];
  value: string;
  onChange: (s: string) => void;
}) {
  return (
    <nav className="filter-nav">
      {labels.map((s) => (
        <button
          key={s}
          className={s === value ? "active" : ""}
          onClick={() => onChange(s)}
        >
          {s}
        </button>
      ))}
    </nav>
  );
}

export function pick(items: Media[], filter: string) {
  if (filter === "Novedades populares")
    return [...items].sort((a, b) => Number(b.year) - Number(a.year));
  if (["Inicio", "Mi lista", "Originales", "Todo"].includes(filter))
    return items;
  const genres: Record<string, number[]> = {
    Acción: [28, 10759],
    Drama: [18],
    "Ciencia ficción": [878, 10765],
  };
  return items.filter((m) =>
    filter === "Películas"
      ? m.type === "movie"
      : filter === "Series"
        ? m.type === "tv"
        : genres[filter]
          ? m.genres?.some((g) => genres[filter].includes(g))
          : true,
  );
}
