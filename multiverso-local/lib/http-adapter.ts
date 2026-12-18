import type {Source} from "./types";
export interface ProviderLookup {
  key:string;
  type:"movie"|"tv";
  title?:string;
  year?:number;
  alternateTitles?:string[];
  imdb?:string;
  tmdbId?:number;
  season?:number;
  episode?:number;
  absolute?:number;
}
export interface HttpAdapter<Query extends ProviderLookup=ProviderLookup> {
  resolve(q:Query,partial?:(sources:Source[])=>void,signal?:AbortSignal):Promise<Source[]>;
}
export function catalogLookup(url:URL,q:ProviderLookup,titles:string[]=[],absolute?:number){
  const aliases=[...new Set([...(q.alternateTitles||[]),...titles])].filter(title=>title&&title!==q.title).slice(0,8);
  for(const [name,value] of Object.entries({key:q.key,imdb:q.imdb,title:q.title,year:q.year,
    ...(q.type==="tv"?{season:q.season,episode:q.episode,absolute:absolute??q.absolute}:{})})){
    if(value!==undefined)url.searchParams.set(name,String(value));
  }
  for(const title of aliases)url.searchParams.append("alias",title);
  return url;
}
