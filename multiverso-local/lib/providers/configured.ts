import {catalogLookup} from "../http-adapter";
import {httpUrl} from "../security";
import type {ProviderConfig,Source} from "../types";
import type {Provider,ResolveRequest} from "./types";
import {normalizeAddonStream} from "./addon-stream";
import {configuredJson} from "./http";
import {resolveProwlarr} from "./prowlarr";

export class ConfiguredProvider implements Provider {
  constructor(private config:ProviderConfig){}
  async resolve(q:ResolveRequest,partial?: (sources:Source[])=>void,parent?:AbortSignal):Promise<Source[]>{
    const base=httpUrl(this.config.url);
    const headers:Record<string,string>={Accept:"application/json"};
    const deadline=AbortSignal.timeout(this.config.kind==="prowlarr"?44000:14000);
    const signal=parent?AbortSignal.any([parent,deadline]):deadline;
    if(this.config.kind==="prowlarr")return resolveProwlarr(this.config,q,base,headers,signal,partial);
    const numbering=q.numbering?.current??(q.numbering?await Promise.race([
      q.numbering.pending,new Promise<null>(resolve=>setTimeout(()=>resolve(null),400)),
    ]):null);
    const data=await configuredJson(catalogLookup(base,q,numbering?.titles,numbering?.absolute),headers,signal);
    if(data?.key!==q.key)throw new Error("El catálogo HTTP devolvió otro título o episodio");
    return (data.streams||[]).slice(0,40).flatMap((s:any,i:number)=>normalizeAddonStream(s,this.config,i,0,[],data.renewal==="catalog-resolve-v1"));
  }

  async renew(mediaKey:string,resourceId:string,signal:AbortSignal):Promise<Source|null>{
    if(this.config.kind!=="catalog-http"||!this.config.enabled)return null;
    const target=httpUrl(this.config.url);
    target.searchParams.set("key",mediaKey);
    target.searchParams.set("refresh","1");
    target.searchParams.set("resource",resourceId);
    const data=await configuredJson(target,{Accept:"application/json"},signal);
    if(data?.key!==mediaKey||data.renewal!=="catalog-resolve-v1"||!Array.isArray(data.streams))return null;
    const exact=data.streams.filter((item:any)=>item?.resourceId===resourceId);
    if(exact.length!==1)return null;
    const [source]=normalizeAddonStream(exact[0],this.config,0,0,[],true);
    return source?.http?.renewal==="catalog-resolve-v1"?source:null;
  }
}
