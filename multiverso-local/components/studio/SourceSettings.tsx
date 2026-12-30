"use client";

import {useRef,useState} from "react";
import {Check,ChevronRight,Cloud,Layers3,Link2,Plus,Search,Trash2,Tv} from "lucide-react";
import {nuveRecommendations} from "@/lib/stremio-presets";
import type {Media,ProviderConfig,Source} from "@/lib/types";
import AddonBrowser from "../AddonBrowser";
import AddonInstall from "../AddonInstall";
import NuvioRepositories from "../NuvioRepositories";
import {api} from "./client";

type Props={
  web:boolean;
  providers:ProviderConfig[];
  nuve?:ProviderConfig;
  sourceFilter:string;
  setSourceFilter:(value:string)=>void;
  initialKey:string;
  priority:ReturnType<typeof useSourcePriority>;
  loadState:()=>Promise<unknown>;
  notify:(message:string)=>void;
  onConfigure:(provider:ProviderConfig)=>void;
  onOpen:(media:Media)=>void;
  onPlay:(media:Media,sources:Source[],key:string,preferredSourceId?:string)=>void;
};

export function useSourcePriority(loadState:Props["loadState"],notify:Props["notify"]){
  const pending=useRef(new Set<string>());
  const [saving,setSaving]=useState<ReadonlySet<string>>(()=>new Set());

  async function change(provider:ProviderConfig,priority:number){
    if(priority===provider.priority||pending.current.has(provider.id))return;
    pending.current.add(provider.id);
    setSaving(new Set(pending.current));
    try{
      await api("provider-priority",{id:provider.id,priority});
      await loadState();
    }catch(error){
      notify((error as Error).message);
    }finally{
      pending.current.delete(provider.id);
      setSaving(new Set(pending.current));
    }
  }

  return {saving,change};
}

export default function SourceSettings({web,providers,sourceFilter,setSourceFilter,initialKey,priority,
  loadState,notify,onConfigure,onOpen,onPlay}:Props){
  const recommended=nuveRecommendations.flatMap((entry,index)=>{
    const provider=providers.find(item=>item.builtin&&item.name===entry.name);
    return provider?[{...entry,provider,icon:[Cloud,Layers3,Tv][index]}]:[];
  });
  const visibleProviders=providers.filter(p=>p.name.toLocaleLowerCase("es").includes(sourceFilter.trim().toLocaleLowerCase("es")));
  const addonGroups=(["stremio","nuvio"] as const).filter(platform=>!web||platform==="stremio").map(platform=>{
    const includes=(p:ProviderConfig)=>(p.kind==="stremio"||p.kind==="nuvio-plugin")&&(p.addonPlatform??"stremio")===platform;
    return {platform, rows:visibleProviders.filter(includes),
      active:providers.filter(p=>includes(p)&&p.enabled&&p.url).length};
  });
  async function installAddon(url:string, platform:"stremio"|"nuvio"){
    await api("provider",{id:crypto.randomUUID(),name:"",kind:"stremio",addonPlatform:platform,url,priority:5,enabled:true});
    await loadState();
    notify("Complemento activo. Luma lo consultará al buscar fuentes.");
  }
  function renderProviderList(rows:ProviderConfig[]){
    return <div className="provider-list">
      {rows.map(p=><div key={p.id}>
        <div>
          <strong>{p.name}</strong>
          <small><span className="connector-state" data-enabled={p.enabled}>
            {p.kind==="nuvio-plugin"&&!p.url?"No disponible":p.kind==="stremio"&&!p.url?"Por configurar":p.enabled?"Activo":"Pausado"}
          </span>{p.builtin&&" · Preinstalado"}</small>
          {p.setupNote&&<small className="connector-note">{p.setupNote}</small>}
        </div>
        <div className="settings-source-actions">
          <label className="settings-source-priority">
            Prioridad
            <select aria-label={`Prioridad de ${p.name}`} value={p.priority} disabled={priority.saving.has(p.id)}
              onChange={event=>void priority.change(p,Number(event.currentTarget.value))}>
              {Array.from({length:11},(_,priority)=><option key={priority} value={priority}>{priority}</option>)}
            </select>
          </label>
          {((p.kind!=="stremio"&&p.kind!=="nuvio-plugin")||p.url)&&<button type="button" onClick={async ()=>{
            try {
              await api("provider-toggle",{id:p.id,enabled:!p.enabled});
              await loadState();
            } catch(error){notify((error as Error).message);}
          }}>{p.enabled?"Pausar":"Activar"}</button>}
          {p.kind==="stremio"&&!p.url&&p.configureUrl&&
            <a href={p.configureUrl} target="_blank" rel="noopener noreferrer">Abrir configuración</a>}
          {p.kind==="stremio"&&<button type="button" onClick={()=>{
            onConfigure(p);
          }}>Configurar</button>}
          {p.kind!=="nuvio-plugin"&&<button type="button" aria-label={`Eliminar ${p.name}`} onClick={async ()=>{
            try {
              await api(`provider/${p.id}`,undefined,"DELETE");
              await loadState();
            } catch(error){notify((error as Error).message);}
          }}><Trash2 size={18}/></button>}
        </div>
      </div>)}
      {!rows.length&&<p className="muted">{sourceFilter?"No hay conectores con ese nombre.":"Todavía no hay complementos añadidos."}</p>}
    </div>;
  }
  function renderAddonCatalogs(rows:ProviderConfig[]){
    const active = rows.filter(p=>p.kind==="stremio"&&p.enabled&&p.url&&(!web||p.addonCatalogs!==false));
    return active.length>0&&<details className="settings-add-source"><summary>Explorar catálogos</summary>
      {active.map(p=><AddonBrowser key={p.id} provider={p} openInLuma={web?onOpen:undefined}
        onPlay={onPlay}/>)}
    </details>;
  }
  return <>
          <section className="settings-preferred-sources" aria-labelledby="recommended-sources-title">
            <div className="settings-recommended-head"><div><h3 id="recommended-sources-title">Fuentes recomendadas</h3><p>Conecta tus servicios de Nuve para reproducir desde tu cuenta.</p></div></div>
            <div className="settings-nuve-list">{recommended.map(({provider,label,description,icon:Icon})=>{
              const connected=Boolean(provider.enabled&&provider.url);
              return <button type="button" key={provider.id} className="settings-nuve-card" onClick={()=>onConfigure(provider)}>
                <span className="settings-nuve-icon"><Icon size={22}/></span>
                <span className="settings-nuve-copy"><strong>{label}</strong><small>{description}</small><span className="settings-nuve-status" data-connected={connected}>{connected?<><Check size={12}/> Conectado</>:provider.url?"En pausa":"Sin conectar"}</span></span>
                <span className="settings-nuve-action">{provider.url?"Editar":"Conectar"}<ChevronRight size={16}/></span>
              </button>;
            })}</div>
          </section>
          <div className="settings-sources-header"><h3>Todos los complementos</h3>
            <label className="settings-filter"><Search size={16}/><input type="search" aria-label="Filtrar complementos" placeholder="Buscar complemento" value={sourceFilter} onChange={event=>setSourceFilter(event.currentTarget.value)}/></label>
          </div>
          <p className="muted">Configura, pausa o cambia la prioridad de tus fuentes. Una prioridad mayor favorece las opciones con respuesta comparable.</p>
          {addonGroups.map(({platform,rows,active})=><details key={platform} className="settings-add-source settings-addon-group" open={sourceFilter.trim()?true:undefined}>
            <summary><span>Complementos {platform==="nuvio"?"Nuvio":"Stremio"}</span><small>{active} {active===1?"activo":"activos"}</small></summary>
            <div className="settings-addon-body">
              <AddonInstall platform={platform} install={installAddon}/>
              {renderProviderList(rows)}
              {renderAddonCatalogs(rows)}
              {platform==="nuvio"&&!providers.some(p=>p.kind==="nuvio-plugin")&&<NuvioRepositories install={installAddon}/>}
            </div>
          </details>)}
          {renderProviderList(visibleProviders.filter(p=>p.kind!=="stremio"&&p.kind!=="nuvio-plugin"))}
          <details className="settings-add-source">
          <summary>Añadir un conector</summary>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              try {
                await api("provider", {
                  id: crypto.randomUUID(),
                  name: f.get("name"),
                  kind: f.get("kind"),
                  url: f.get("url"),
                  priority: Number(f.get("priority")),
                  enabled: true,
                  mediaKey: f.get("key") || undefined,
                });
                await loadState();
                notify("Conector guardado");
                form.reset();
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            <div className="form-row">
              <label>
                Nombre
                <input
                  name="name"
                  required
                  maxLength={80}
                  placeholder="Mi servidor"
                />
              </label>
              <label>
                Tipo
                <select name="kind">
                  <option value="direct">HTTP / HTTPS directo</option>
                  {!web&&<option value="prowlarr">Prowlarr · servidor propio</option>}
                  {!web&&<option value="catalog-http">Catálogo HTTP autorizado</option>}
                  {!web&&<option value="realdebrid">Real-Debrid · enlace</option>}
                  {!web&&<option value="alldebrid">AllDebrid · enlace</option>}
                </select>
              </label>
            </div>
            <label>
              URL del video, catálogo o servidor
              <input
                name="url"
                type="url"
                required
                placeholder="https://mi-proveedor/manifest.json"
              />
            </label>
            <div className="form-row">
              <label>
                Clave del título
                <input
                  name="key"
                  defaultValue={initialKey}
                  placeholder="movie:123 o tv:123:1:1"
                />
              </label>
              <label>
                Prioridad
                <select name="priority" defaultValue="5">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted">
              Los conectores de Debrid usan la clave del servicio guardada en este equipo.
            </p>
            <button className="primary">
              <Plus size={18} /> Guardar conector
            </button>
          </form>
          </details>
  </>;
}
