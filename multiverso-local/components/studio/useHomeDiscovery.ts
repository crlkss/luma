import {startTransition,useEffect,useRef,useState} from "react";
import {demo} from "@/lib/demo";
import {mediaKey,type Media} from "@/lib/types";

type CatalogType=Media["type"];
export type DiscoveryPage={items:Media[];page:number;totalPages:number;demo:boolean};

const emptyDiscovery = (type: CatalogType): DiscoveryPage => ({
  items: demo.filter(media=>media.type===type), page:0, totalPages:1, demo:true,
});
export function mergeCatalog(items:Media[]){
  const unique=new Map<string,Media>();
  for(const item of items){
    const key=mediaKey(item);
    if(!unique.has(key))unique.set(key,item);
  }
  return [...unique.values()];
}

export function useHomeDiscovery(discoverHome:boolean,television:boolean){
  const [discovery,setDiscovery]=useState<Record<CatalogType,DiscoveryPage>>({
    movie:emptyDiscovery("movie"),tv:emptyDiscovery("tv"),
  });
  const [discoveryError,setDiscoveryError]=useState("");
  const [discoveryBusy,setDiscoveryBusy]=useState<Partial<Record<CatalogType,boolean>>>({});
  const [discoveryMoreError,setDiscoveryMoreError]=useState<Partial<Record<CatalogType,string>>>({});
  const [discoveryRetry,setDiscoveryRetry]=useState(0);
  const moreDiscoveryRequest=useRef<Partial<Record<CatalogType,AbortController>>>({});
  const discoveryReady=discovery.tv.page>0&&discovery.movie.page>0;
  useEffect(()=>{
    if(!discoverHome||discoveryReady)return;
    if(television)tvDiagnostic("catalog-loading");
    const abort=new AbortController();
    setDiscoveryError("");
    void Promise.all((["movie","tv"] as const).map(async type=>{
      const response=await fetch(`/api/discovery?type=${type}&region=MX`,{signal:abort.signal});
      if(!response.ok)throw new Error("No se pudo actualizar el catálogo.");
      return await response.json() as Omit<DiscoveryPage,"page">;
    })).then(([movie,tv])=>{
      if(!abort.signal.aborted){
        startTransition(()=>setDiscovery({movie:{...movie,page:1},tv:{...tv,page:1}}));
        if(television)tvDiagnostic("catalog-ready");
      }
    }).catch(error=>{if(!abort.signal.aborted)setDiscoveryError(error.message);});
    return()=>abort.abort();
  },[discoverHome,discoveryReady,discoveryRetry]);
  useEffect(()=>()=>Object.values(moreDiscoveryRequest.current).forEach(request=>request?.abort()),[]);

  async function moreDiscovery(type: CatalogType){
    if(moreDiscoveryRequest.current[type])return;
    const current=discovery[type];
    if(!current.page||current.page>=current.totalPages)return;
    const request=new AbortController();
    moreDiscoveryRequest.current[type]=request;
    setDiscoveryBusy(before=>({...before,[type]:true}));
    setDiscoveryMoreError(before=>({...before,[type]:undefined}));
    const page=current.page+1;
    try {
      const response=await fetch(`/api/discovery?type=${type}&region=MX&page=${page}`,{signal:request.signal});
      if(!response.ok)throw new Error("No se pudieron cargar más títulos.");
      const result: Omit<DiscoveryPage,"page">=await response.json();
      if(!request.signal.aborted)setDiscovery(previous=>({...previous,
        [type]:{...result,page,items:mergeCatalog([...previous[type].items,...result.items])},
      }));
    }catch(error){
      if(!request.signal.aborted)setDiscoveryMoreError(before=>({...before,[type]:(error as Error).message}));
    }finally{
      if(moreDiscoveryRequest.current[type]===request){
        delete moreDiscoveryRequest.current[type];
        if(!request.signal.aborted)setDiscoveryBusy(before=>({...before,[type]:false}));
      }
    }
  }

  function retryDiscovery(){
    setDiscoveryRetry(value=>value+1);
  }

  return {discovery,discoveryReady,discoveryError,discoveryBusy,discoveryMoreError,moreDiscovery,retryDiscovery};
}

export function tvDiagnostic(detail:string){
  window.dispatchEvent(new CustomEvent("luma:tv-diagnostic",{detail}));
}
