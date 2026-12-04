"use client";

import {useState} from "react";
import {nuvioRepositories} from "@/lib/luma/addon-manifest";

export default function NuvioRepositories() {
  const [status,setStatus]=useState<Record<string,string>>({});
  async function inspect(id:string) {
    setStatus(value=>({...value,[id]:"Revisando…"}));
    let message:string;
    try {
      const response=await fetch(`/api/nuvio-manifest/${id}`,{signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw new Error();
      const result=await response.json();
      const version=result.version?` · v${result.version}`:"";
      message=result.kind==="script"?`Plugin JavaScript de Nuvio${version}`:`Complemento HTTP${version}`;
    } catch {message="No se pudo revisar el manifiesto. Puedes volver a intentarlo.";}
    setStatus(value=>({...value,[id]:message}));
  }
  return <details className="settings-add-source nuvio-repositories">
    <summary>Complementos Nuvio</summary>
    <p className="muted">Añade los complementos HTTPS de Nuvio desde «Añadir un conector». Aquí puedes revisar los cuatro repositorios de plugins sin cargar su código.</p>
    {(["Latino","Multilenguaje"] as const).map(group=><section key={group}>
      <h4>{group}</h4>
      <ul>{nuvioRepositories.filter(item=>item.group===group).map(item=><li key={item.id}>
        <div><strong>{item.name}</strong>{status[item.id]&&<small role="status">{status[item.id]}</small>}</div>
        <button type="button" className="secondary" onClick={()=>void inspect(item.id)} disabled={status[item.id]==="Revisando…"}
          aria-label={`Revisar manifiesto de ${item.name}`}>Revisar</button>
      </li>)}</ul>
    </section>)}
  </details>;
}
