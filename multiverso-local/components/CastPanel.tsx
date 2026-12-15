"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import {Cast,Check,RefreshCw,Tv} from "lucide-react";
import {castRequest,type CastPlayback} from "@/lib/luma/cast";

type Send = {title:string;playback:()=>CastPlayback;onSent:()=>void};
export default function CastPanel({profile,receiver,onReceive}:{
  profile:string; receiver?:Send; onReceive:(playback:CastPlayback)=>void;
}){
  const receive=useRef(onReceive);
  receive.current=onReceive;
  const [input,setInput]=useState("");
  const [code,setCode]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [expired,setExpired]=useState(false);
  const [generation,regenerate]=useState(0);

  useEffect(()=>{
    if(receiver)return;
    let active=true;
    let opened=false;
    let deadline=0;
    let timer:number|undefined;
    const controller=new AbortController();
    const ticket=crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
    function schedule(){timer=window.setTimeout(check,2200);}
    async function check(){
      if(Date.now()>=deadline){setExpired(true);return;}
      try{
        const state=await castRequest(profile,"poll",{ticket},controller.signal);
        if(!active)return;
        if(state.expired){setExpired(true);return;}
        if(state.playback){receive.current(state.playback);return;}
        setError("");
      }catch{
        if(!active)return;
        setError("Reconectando con Luma…");
      }
      schedule();
    }
    setCode("");setError("");setExpired(false);
    void castRequest(profile,"open",{ticket},controller.signal).then(state=>{
      if(!state.code||!state.expiresAt)throw new Error("No se pudo generar el código.");
      if(!active){void castRequest(profile,"cancel",{ticket}).catch(()=>{});return;}
      opened=true;
      deadline=Date.parse(state.expiresAt);
      setCode(state.code);
      schedule();
    }).catch(cause=>{if(active){setError((cause as Error).message);setExpired(true);}});
    return()=>{
      active=false;
      window.clearTimeout(timer);
      controller.abort();
      if(opened)void castRequest(profile,"cancel",{ticket}).catch(()=>{});
    };
  },[profile,receiver,generation]);

  async function send(event:FormEvent){
    event.preventDefault();
    if(!receiver||busy||input.length!==6)return;
    setBusy(true);setError("");
    try{
      await castRequest(profile,"send",{code:input,playback:receiver.playback()});
      receiver.onSent();
    }catch(cause){setError((cause as Error).message);}
    finally{setBusy(false);}
  }

  return <div className="luma-cast-panel">
    {receiver?<form onSubmit={send}>
      <div className="luma-cast-detail"><Cast size={27}/><div><strong>{receiver.title}</strong><p>En la TV, entra a Luma con este mismo perfil y elige «Recibir en esta pantalla».</p></div></div>
      <label htmlFor="luma-cast-code">Código de la TV</label>
      <input id="luma-cast-code" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off"
        placeholder="000000" value={input} onChange={event=>setInput(event.target.value.replace(/\D/g,""))}/>
      <button className="primary" disabled={busy||input.length!==6}><Check size={18}/>{busy?"Enviando…":"Enviar a la TV"}</button>
    </form>:<>
      <div className="luma-cast-detail"><Tv size={27}/><p>En el celular, abre el reproductor, toca «Transmitir a Luma» y escribe el código de esta pantalla.</p></div>
      {!expired&&<output className="luma-cast-receiver-code" aria-live="polite">{code||"······"}</output>}
      {expired?<button type="button" data-tv-initial className="secondary" onClick={()=>regenerate(value=>value+1)}><RefreshCw size={16}/> Generar otro código</button>:
        <small>Usa el mismo perfil en ambos dispositivos. El código vence en 5 minutos.</small>}
    </>}
    {error&&<p role="alert" className="luma-cast-error">{error}</p>}
  </div>;
}
