"use client";

import {useEffect,useRef} from "react";
import {revealDetail,touchWeb} from "../CatalogMotion";
import {X} from "lucide-react";

export default function Modal({
  title,
  close,
  children,
  wide = false,
  busy = false,
  theme,
  className,
  openingRect,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  wide?: boolean;
  busy?: boolean;
  theme?: string;
  className?: string;
  openingRect?: DOMRect;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing=useRef<ReturnType<typeof setTimeout>|null>(null);
  function dismiss(){
    if(busy)return;
    if(touchWeb()||matchMedia("(prefers-reduced-motion: reduce)").matches){close();return;}
    if(closing.current)return;
    ref.current?.classList.add("menu-leaving");
    closing.current=setTimeout(close,150);
  }
  useEffect(() => {
    const el = ref.current;
    if(!el)return;
    const previousFocus=document.activeElement;
    el.showModal();
    el.scrollTop=0;
    const initial=el.querySelector<HTMLButtonElement>("button[data-tv-initial]:enabled");
    if(initial){initial.focus({preventScroll:true});el.scrollTop=0;}
    const art=el.querySelector<HTMLElement>(".detail-art");
    if(art&&openingRect)revealDetail(art,openingRect);
    return () => {
      if(closing.current)clearTimeout(closing.current);
      el.close();
      if(!document.querySelector("dialog[open]")&&previousFocus instanceof HTMLElement&&previousFocus.isConnected){
        previousFocus.focus({preventScroll:true});
      }
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide" : ""} ${theme ? `detail-shell detail-shell-${theme}` : ""} ${className||""}`}
      aria-label={title}
      onCancel={e=>{e.preventDefault();dismiss();}}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="Cerrar" onClick={dismiss}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
