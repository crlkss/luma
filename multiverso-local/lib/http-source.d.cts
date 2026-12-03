export type HttpSource = {
  providerId:string;
  resourceId?:string;
  url:string;
  format:"mkv"|"webm"|"mp4"|"hls"|"dash"|"unknown";
  requestHeaders:Record<string,string>;
  expiresAt:number|null;
  access:{requestOrigin:string;allowPrivate:boolean;range:"unknown"};
  renewal:"catalog-resolve-v1"|null;
};
export function contract(url:string,provider:string,entry?:{renewal?:unknown;resourceId?:unknown;format?:unknown;requestHeaders?:unknown;expiresAt?:unknown;allowPrivate?:boolean}):HttpSource;
export function identity(source:{url:string;http?:HttpSource}):string;
