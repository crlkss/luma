"use client";

import {useEffect,useState} from "react";
import {X,Minus,Maximize2} from "lucide-react";

type WindowAction = "close" | "minimize" | "maximize";

export default function WindowControls({standalone=false}:{standalone?:boolean}) {
  const [action,setAction]=useState<((value:WindowAction)=>Promise<void>)>();
  useEffect(()=>{
    const desktop=window as Window & {multiversoDesktop?:{windowAction?:(value:WindowAction)=>Promise<void>}};
    setAction(()=>desktop.multiversoDesktop?.windowAction);
  },[]);
  if(!action)return null;
  const controls=[
    {value:"close",label:"Cerrar ventana",Icon:X},
    {value:"minimize",label:"Minimizar ventana",Icon:Minus},
    {value:"maximize",label:"Maximizar o restaurar ventana",Icon:Maximize2},
  ] as const;
  return <div className={"prisma-window-controls"+(standalone?" prisma-window-controls-standalone":"")}
    role="group" aria-label="Controles de ventana">
    {controls.map(({value,label,Icon})=><button type="button" key={value} data-action={value}
      aria-label={label} title={label} onClick={()=>void action(value).catch(()=>{})}>
      <span><Icon size={9} strokeWidth={2.4} aria-hidden="true"/></span>
    </button>)}
  </div>;
}
