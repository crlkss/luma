"use client";

import {useState} from "react";
import {nuvioManifestUrl,nuvioRepositories} from "@/lib/luma/addon-manifest";

type RepositoryStatus = {message:string; playback?:boolean; busy?:boolean};

export default function NuvioRepositories({install}: {install:(url:string, platform:"nuvio")=>Promise<void>}) {
  const [status,setStatus]=useState<Record<string,RepositoryStatus>>({});
  const update=(id:string, next:RepositoryStatus)=>setStatus(value=>({...value,[id]:next}));
  async function inspect(id:string) {
    update(id,{message:"Revisando…",busy:true});
    try {
      const response=await fetch(`/api/nuvio-manifest/${id}`,{signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw new Error();
      const result=await response.json();
      const version=result.version?` · v${result.version}`:"";
      update(id,result.kind==="script"
        ? {message:`${result.plugins ?? 0} plugins · Requiere la app Nuvio${version}`}
        : {message:result.streams?`Listo para añadir${version}`:`Sin fuentes de vídeo${version}`,playback:result.streams});
    } catch {update(id,{message:"No pudimos revisar el repositorio. Inténtalo de nuevo."});}
  }
  return <details className="settings-add-source nuvio-repositories">
    <summary>Repositorios de plugins · {nuvioRepositories.length}</summary>
    <p className="muted">Estos repositorios se abren con Nuvio. Si el proveedor ofrece un complemento HTTPS de vídeo, puedes añadirlo arriba para usarlo en Luma.</p>
    {(["Latino","Multilenguaje"] as const).map(group=><section key={group}>
      <h4>{group}</h4>
      <ul>{nuvioRepositories.filter(item=>item.group===group).map(item=><li key={item.id}>
        <div><strong>{item.name}</strong><small role="status">{status[item.id]?.message || "Requiere la app Nuvio"}</small></div>
        {status[item.id]?.playback
          ? <button type="button" className="secondary" disabled={status[item.id].busy} onClick={async()=>{
            update(item.id,{message:"Añadiendo…",playback:true,busy:true});
            try {
              await install(nuvioManifestUrl(item.repository),"nuvio");
              update(item.id,{message:"Añadido a Complementos Nuvio"});
            } catch (error) {update(item.id,{message:(error as Error).message,playback:true});}
          }}>Añadir</button>
          : <button type="button" className="secondary" onClick={()=>void inspect(item.id)} disabled={status[item.id]?.busy}
            aria-label={`Revisar manifiesto de ${item.name}`}>Revisar</button>}
      </li>)}</ul>
    </section>)}
  </details>;
}
