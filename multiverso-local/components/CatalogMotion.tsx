"use client";

import {flushSync} from "react-dom";

const motionPreference = "(prefers-reduced-motion: reduce)";

export const touchWeb = ()=>typeof document!=="undefined"&&document.documentElement.classList.contains("luma-web")&&matchMedia("(pointer: coarse), (max-width: 700px)").matches;

export function navigateWithMotion(update:()=>void) {
  if(touchWeb()||!document.startViewTransition||document.documentElement.classList.contains("luma-android")||
    matchMedia(motionPreference).matches||document.querySelector("dialog[open]")){
    update();
    return;
  }
  document.startViewTransition(()=>flushSync(update));
}

export function revealDetail(art:HTMLElement, from:DOMRect) {
  if(touchWeb()||matchMedia(motionPreference).matches)return;
  const to=art.getBoundingClientRect();
  if(!to.width||!to.height||!from.width||!from.height)return;
  const x=from.left+from.width/2-to.left-to.width/2;
  const y=from.top+from.height/2-to.top-to.height/2;
  const scale=Math.max(.3,Math.min(.85,Math.max(from.width/to.width,from.height/to.height)));
  art.animate([
    {transform:`translate(${x}px,${y}px) scale(${scale})`,opacity:.4,borderRadius:"16px"},
    {transform:"none",opacity:1,borderRadius:"0px"},
  ],{duration:330,easing:"cubic-bezier(.2,.76,.25,1)"});
}
