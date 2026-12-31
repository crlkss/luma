"use client";

import { ArrowDownToLine, Bookmark, Film, Home, Search, Tv, UsersRound } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

const tabs = [
  ["home", "Inicio", Home],
  ["movie", "Catálogo", Film],
  ["live", "TV", Tv],
  ["list", "Mi lista", Bookmark],
  ["downloads", "Descargas", ArrowDownToLine],
  ["community", "Comunidad", UsersRound],
  ["search", "Buscar", Search],
] as const;

type Tab = (typeof tabs)[number][0];

export default function PrismaNavigation({ active, onSelect, television = false, downloads = false }: {
  active?: string;
  onSelect: (tab: Tab) => void;
  television?: boolean;
  downloads?: boolean;
}) {
  const touchWeb=typeof document!=="undefined"&&document.documentElement.classList.contains("luma-web")&&matchMedia("(pointer: coarse), (max-width: 700px)").matches;
  const visibleTabs=tabs.filter(([value])=>(value!=="downloads"||downloads&&!television)&&(!television||value!=="community"));
  if(television||touchWeb)return <nav className={"prisma-nav-links "+(television?"tv-nav-links":"touch-nav-links")} aria-label="Principal">
    {visibleTabs.map(([value,label,Icon])=><button key={value} type="button" aria-label={label}
      aria-current={active===value?"page":undefined} onClick={()=>onSelect(value)}>
      <Icon aria-hidden="true"/><span className="prisma-nav-label">{label}</span>
    </button>)}
  </nav>;

  return (
    <LiquidSwitch as="nav" className="prisma-nav-links" label="Principal" value={active}
      options={visibleTabs.map(([value, label, Icon])=>({value, label, icon:<Icon size={17} aria-hidden="true" />}))}
      onChange={onSelect}/>
  );
}

export function LiquidSwitch<Value extends string>({as:Group="div",className,label,value,options,onChange}:{
  as?:"nav"|"div";
  className:string;
  label:string;
  value?:string;
  options:ReadonlyArray<{value:Value;label:string;icon?:ReactNode}>;
  onChange:(value:Value)=>void;
}){
  const filter = useId();
  const nav = useRef<HTMLElement>(null);
  const requested = useRef<Value | null>(null);

  useLayoutEffect(() => {
    const menu = nav.current;
    if (!menu) return;
    const selected = menu.querySelector<HTMLButtonElement>('button[aria-current="page"],button[aria-pressed="true"]');
    function position(animate: boolean) {
      if (!menu || !selected) return;
      menu.dataset.moving = String(animate);
      menu.style.setProperty("--pill-x", selected.offsetLeft + "px");
      menu.style.setProperty("--pill-y", selected.offsetTop + "px");
      menu.style.setProperty("--pill-width", selected.offsetWidth + "px");
      menu.style.setProperty("--pill-height", selected.offsetHeight + "px");
    }

    const animate = requested.current === value && menu.dataset.ready === "true";
    requested.current = null;
    position(animate);
    menu.dataset.ready = String(Boolean(selected));
    if (!selected || typeof ResizeObserver==="undefined" || document.documentElement.classList.contains("luma-tv")) return;

    // A resize should align the pill to the new geometry without replaying a click.
    const observer = new ResizeObserver(() => {
      if (menu.style.getPropertyValue("--pill-x") !== selected.offsetLeft + "px" ||
          menu.style.getPropertyValue("--pill-y") !== selected.offsetTop + "px" ||
          menu.style.getPropertyValue("--pill-width") !== selected.offsetWidth + "px" ||
          menu.style.getPropertyValue("--pill-height") !== selected.offsetHeight + "px") {
        position(false);
      }
    });
    observer.observe(menu);
    observer.observe(selected);
    return () => observer.disconnect();
  }, [value]);

  return (
    <Group ref={node=>{nav.current=node;}} aria-label={label} role={Group==="div"?"group":undefined} className={className+" liquid-switch"}>
      <svg className="prisma-nav-filter" aria-hidden="true" focusable="false">
        <defs>
          <filter id={filter} x="-16%" y="-90%" width="132%" height="280%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="5.5" result="blur" />
            <feColorMatrix in="blur" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 17 -8" result="liquid" />
            <feComposite in="SourceGraphic" in2="liquid" operator="over" />
          </filter>
        </defs>
      </svg>
      <span className="prisma-nav-liquid" aria-hidden="true" style={{ filter: `url("#${filter}")` }}>
        <i /><i />
      </span>
      {options.map(option=>(
        <button key={option.value} type="button" aria-label={option.label}
          aria-current={Group==="nav"&&value===option.value?"page":undefined}
          aria-pressed={Group==="div"?value===option.value:undefined} onClick={()=>{
            if(value!==option.value)requested.current=option.value;
            onChange(option.value);
          }}>
          {option.icon}
          <span className="prisma-nav-label"><span>{option.label}</span><b aria-hidden="true">{option.label}</b></span>
        </button>
      ))}
    </Group>
  );
}
