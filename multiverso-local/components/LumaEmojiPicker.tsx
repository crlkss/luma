"use client";

import {useEffect,useRef,useState} from "react";

export default function LumaEmojiPicker({select}:{select:(emoji:string)=>void}){
  const container=useRef<HTMLDivElement>(null);
  const callback=useRef(select);
  callback.current=select;
  const [error,setError]=useState(false);
  useEffect(()=>{
    const target=container.current;
    let active=true;
    const width=target?.clientWidth??300;
    void Promise.all([import("emoji-mart"),import("@emoji-mart/data/sets/15/apple.json"),import("@emoji-mart/data/i18n/es.json")]).then(([{Picker},data,i18n])=>{
      if(!active||!target)return;
      const picker=new Picker({data:data.default,i18n:i18n.default,set:"apple",theme:"dark",previewPosition:"none",
        skinTonePosition:"search",maxFrequentRows:1,perLine:width<280?6:8,emojiButtonSize:31,emojiSize:22,sheetSize:32,
        onEmojiSelect:(emoji:{native:string})=>callback.current(emoji.native)});
      target.replaceChildren(picker as unknown as HTMLElement);
    }).catch(()=>{if(active)setError(true);});
    return ()=>{active=false;target?.replaceChildren();};
  },[]);
  return <div className="luma-emoji-picker" aria-label="Selector de emojis"><div ref={container}/>{error&&<small role="status">El selector no pudo cargar. Puedes usar el teclado del dispositivo.</small>}</div>;
}
