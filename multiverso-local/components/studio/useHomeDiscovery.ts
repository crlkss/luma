import {startTransition,useEffect,useRef,useState} from "react";
import {demo} from "@/lib/demo";
import {mediaKey,type Media} from "@/lib/types";
import {curatedHome} from "@/lib/luma/catalog-programs";

type CatalogType=Media["type"];
export type DiscoveryPage={items:Media[];page:number;totalPages:number;demo:boolean};

const homeCacheKey=(type:CatalogType)=>`luma:home:first:mx:v2:${type}`;
const cachedDiscovery=(type:CatalogType):DiscoveryPage|undefined=>{
  try{const stored=JSON.parse(localStorage.getItem(homeCacheKey(type))||"null");
    if(stored&&Date.now()-stored.at<7*86400000&&Array.isArray(stored.data.items)&&stored.data.items.length)return stored.data;
  }catch{}return undefined;
};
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
  const [discovery,setDiscovery]=useState<Record<CatalogType,DiscoveryPage>>(()=>({
    movie:cachedDiscovery("movie")??emptyDiscovery("movie"),tv:cachedDiscovery("tv")??emptyDiscovery("tv"),
  }));
  const [discoveryError,setDiscoveryError]=useState("");
  const [discoveryBusy,setDiscoveryBusy]=useState<Partial<Record<CatalogType,boolean>>>({});
  const [discoveryMoreError,setDiscoveryMoreError]=useState<Partial<Record<CatalogType,string>>>({});
  const [discoveryRetry,setDiscoveryRetry]=useState(0);
  const moreDiscoveryRequest=useRef<Partial<Record<CatalogType,AbortController>>>({});
  const refreshed=useRef(false);
  const browsed=useRef(new Set<CatalogType>());
  const discoveryReady=discovery.tv.page>0||discovery.movie.page>0;
  useEffect(()=>{
    if(!discoverHome||refreshed.current)return;
    if(television)tvDiagnostic("catalog-loading");
    const abort=new AbortController();
    setDiscoveryError("");
    const jobs=(["movie","tv"] as const).map(async type=>{
      const response=await fetch(`/api/discovery?type=${type}&region=MX`,{signal:abort.signal});
      if(!response.ok)throw new Error("No se pudo actualizar el catálogo.");
      let result={...await response.json(),page:1} as DiscoveryPage;
      if(!result.demo)result={...result,items:result.items.filter(curatedHome)};
      if(!abort.signal.aborted&&result.items.length)startTransition(()=>setDiscovery(previous=>browsed.current.has(type)?previous:{...previous,[type]:result}));
      if(!result.demo&&result.items.length<8&&result.totalPages>1){
        try{const second=await fetch(`/api/discovery?type=${type}&region=MX&page=2`,{signal:abort.signal});
          if(second.ok){const extra=await second.json();result={...result,page:2,items:mergeCatalog([...result.items,...extra.items.filter(curatedHome)])};}
        }catch{}
      }
      if(abort.signal.aborted)return;
      if(result.items.length&&!result.demo)try{localStorage.setItem(homeCacheKey(type),JSON.stringify({at:Date.now(),data:result}));}catch{}
      startTransition(()=>setDiscovery(previous=>browsed.current.has(type)||(!result.items.length&&previous[type].page>0)?previous:{...previous,[type]:result}));
    });
    void Promise.allSettled(jobs).then(results=>{
      if(abort.signal.aborted)return;
      refreshed.current=results.every(result=>result.status==="fulfilled");
      if(!refreshed.current)setDiscoveryError("No se pudo actualizar parte del catálogo. Puedes volver a intentarlo.");
      if(television)tvDiagnostic("catalog-ready");
    });
    return()=>abort.abort();
  },[discoverHome,discoveryRetry]);
  useEffect(()=>()=>Object.values(moreDiscoveryRequest.current).forEach(request=>request?.abort()),[]);

  async function moreDiscovery(type: CatalogType){
    if(moreDiscoveryRequest.current[type])return;
    const current=discovery[type];
    if(!current.page||current.page>=current.totalPages)return;
    browsed.current.add(type);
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
        [type]:{...result,page,items:mergeCatalog([...previous[type].items,...result.items.filter(curatedHome)])},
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
