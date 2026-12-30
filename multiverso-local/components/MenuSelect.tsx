"use client";

import {useEffect,useId,useRef,useState} from "react";
import {Check,ChevronDown} from "lucide-react";

export default function MenuSelect({label,value,options,onChange,disabled,variant}:{
  label:string; value:string|number; options:{value:string|number;label:string}[];
  onChange:(value:string)=>void; disabled?:boolean; variant?:"season";
}){
  const [open,setOpen]=useState(false);
  const [space,setSpace]=useState<{up:boolean;height:number;width?:number;left?:number}>({up:false,height:240});
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const id=useId();
  const selected=options.findIndex(option=>String(option.value)===String(value));
  const focus=(index:number)=>list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[index]?.focus();
  function show(){
    const box=trigger.current?.getBoundingClientRect();
    const view=trigger.current?.ownerDocument.defaultView;
    const clip=root.current?.closest(".player-menu-body,.settings-scroll,.native-side,.cinema-settings,dialog")?.getBoundingClientRect();
    if(box){
      const below=Math.min((view?.innerHeight??0),clip?.bottom??(view?.innerHeight??0))-box.bottom-8;
      const above=box.top-Math.max(0,clip?.top??0)-8;
      const up=below<200&&above>below;
      const leftEdge=Math.max(8,(clip?.left??0)+8);
      const rightEdge=Math.min((view?.innerWidth??box.right)-8,(clip?.right??Infinity)-8);
      const width=Math.min(Math.max(48,rightEdge-leftEdge),Math.max(box.width,220));
      const left=Math.max(leftEdge,Math.min(box.left,rightEdge-width))-box.left;
      setSpace({up,height:Math.max(44,Math.min(variant==="season"?380:260,up?above:below)),width,left});
    }
    setOpen(true);
  }
  function select(index:number){
    const option=options[index];
    if(!option)return;
    setOpen(false);
    trigger.current?.focus();
    onChange(String(option.value));
  }

  useEffect(()=>{
    if(!open)return;
    focus(Math.max(0,selected));
    function dismiss(event:PointerEvent){
      if(!root.current?.contains(event.target as Node|null))setOpen(false);
    }
    const doc=root.current?.ownerDocument;
    doc?.addEventListener("pointerdown",dismiss);
    return()=>doc?.removeEventListener("pointerdown",dismiss);
  },[open,selected]);

  return <div className="prisma-select" ref={root} data-open={open} data-up={space.up} data-variant={variant} onBlur={event=>{
    if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);
  }}>
    <button type="button" className="prisma-select-trigger" ref={trigger} disabled={disabled||!options.length}
      aria-label={label+": "+(options[selected]?.label??"Elegir")} aria-haspopup="listbox" aria-controls={id}
      aria-expanded={open} onClick={()=>open?setOpen(false):show()}
      onKeyDown={event=>{
        if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();show();}
      }}>
      <span>{options[selected]?.label??"Elegir"}</span><ChevronDown size={17}/>
    </button>
    <div ref={list} className="prisma-select-options" id={id} role="listbox" aria-label={label} inert={!open} style={{maxHeight:space.height,width:space.width,left:space.left,right:"auto",maxWidth:"none"}}
      onKeyDown={event=>{
        const index=Number((event.currentTarget.ownerDocument.activeElement as HTMLElement)?.dataset.index??selected);
        switch(event.key){
          case "Escape": event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();break;
          case "Enter":
          case " ": event.preventDefault();event.stopPropagation();select(index);break;
          case "ArrowDown": event.preventDefault();focus(Math.min(options.length-1,index+1));break;
          case "ArrowUp": event.preventDefault();focus(Math.max(0,index-1));break;
          case "Home": event.preventDefault();focus(0);break;
          case "End": event.preventDefault();focus(options.length-1);break;
        }
      }}>
      {options.map((option,i)=><button key={option.value} type="button" role="option" tabIndex={-1}
        data-index={i} aria-selected={i===selected} title={option.label} onClick={()=>select(i)}>
        <span>{option.label}</span>{i===selected&&<Check size={16}/>}
      </button>)}
    </div>
  </div>;
}
