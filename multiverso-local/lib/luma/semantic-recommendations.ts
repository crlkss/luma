import {type Media} from "../types";
import {supabasePublicUrl,supabasePublicKey} from "./public-catalog-config";
import {readTitleIndex} from "./title-index";
import {recommendationFamily,titleAliases,type recommendationSignals} from "./taste-ranking";

type Signals=ReturnType<typeof recommendationSignals>;
type Vector=Float32Array;
type Packed={values:Int8Array;inverseNorm:number};
type Index=Map<string,Packed>;
const dimensions=128;
let pending:Promise<Index>|undefined;
const key=(media:Media)=>media.type+":"+(media.tmdbId||media.id);
function normalize(values:ArrayLike<number>):Vector{
  const vector=Float32Array.from(values);
  const norm=Math.sqrt(vector.reduce((sum,value)=>sum+value*value,0));
  if(norm)for(let i=0;i<vector.length;i++)vector[i]/=norm;
  return vector;
}
function dot(a:Vector,b:Vector){
  let score=0;
  for(let i=0;i<dimensions;i++)score+=a[i]*b[i];
  return score;
}
function weightedDot(a:Vector,b:Packed){
  let score=0;
  for(let i=0;i<dimensions;i++)score+=a[i]*b.values[i];
  return score*b.inverseNorm;
}
export function decodeEmbedding(encoded:string|number[]):Packed|undefined{
  try{
    const values=typeof encoded==="string"?Int8Array.from(atob(encoded),character=>character.charCodeAt(0)):Int8Array.from(encoded);
    if(values.length!==dimensions)return;
    let sum=0;
    for(const n of values)sum+=n*n;
    if(sum===0)return;
    return {values,inverseNorm:1/Math.sqrt(sum)};
  }catch{return undefined;}
}
const yieldFrame=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
function lookup(index:Index,media:Media){return index.get(key(media));}
function readVectors(){
  if(typeof document==="undefined")return Promise.resolve(new Map<string,Packed>());
  return pending??=fetch(new URL("luma-title-vectors.v1.json",document.baseURI))
    .then(async response=>{
      if(!response.ok)throw Error("Índice vectorial no disponible");
      const payload=await response.json() as {dimensions:number;rows:[string,string|number[]][]};
      if(payload.dimensions!==dimensions)throw Error("Dimensiones incompatibles");
      const index:Index=new Map();
      for(let offset=0;offset<payload.rows.length;offset+=1000){
        for(const [id,encoded] of payload.rows.slice(offset,offset+1000)){
          const vector=decodeEmbedding(encoded);
          if(vector)index.set(id,vector);
        }
        if(offset+1000<payload.rows.length)await yieldFrame();
      }
      return index;
    }).catch(()=>{pending=undefined;return new Map<string,Packed>();});
}
export function sequentialInterests(index:Index,signals:Signals,anchor?:Media){
  const groups=new Map<string,{vector:Vector;weight:number}>();
  const sequence=anchor?[{media:anchor,weight:1}]:signals.positive;
  for(const {media,weight} of sequence){
    const packed=lookup(index,media);
    if(!packed)continue;
    const vector=normalize(packed.values);
    const family=recommendationFamily(media);
    const group=[...groups.entries()].find(([name,value])=>name.startsWith(family+":")&&dot(normalize(value.vector),vector)>.63)?.[0]??family+":"+groups.size;
    const prior=groups.get(group)??{vector:new Float32Array(dimensions),weight:0};
    for(let i=0;i<dimensions;i++)prior.vector[i]+=vector[i]*weight;
    prior.weight+=weight;groups.set(group,prior);
  }
  return [...groups.values()].sort((a,b)=>b.weight-a.weight).slice(0,5)
    .map(group=>({vector:normalize(group.vector),weight:group.weight}));
}
async function cloudNeighbors(interests:ReturnType<typeof sequentialInterests>,signal:AbortSignal){
  const results=await Promise.allSettled(interests.slice(0,3).map(async interest=>{
    const response=await fetch(supabasePublicUrl+"/rest/v1/rpc/luma_recommendation_neighbors",{
      method:"POST",headers:{apikey:supabasePublicKey,"Content-Type":"application/json"},
      body:JSON.stringify({query_embedding:Array.from(interest.vector),match_count:100}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(1200)]),
    });
    if(!response.ok)return [];
    return await response.json() as {title_key:string;similarity:number}[];
  }));
  return new Set(results.flatMap(result=>result.status==="fulfilled"?result.value.map(row=>row.title_key):[]));
}
export async function semanticCandidates(signals:Signals,signal:AbortSignal,anchor?:Media){
  const [index,titles]=await Promise.all([readVectors(),readTitleIndex()]);
  if(signal.aborted)return {items:[] as Media[],scores:new Map<string,number>()};
  const interests=sequentialInterests(index,signals,anchor);
  const remote=cloudNeighbors(interests,signal).catch(()=>new Set<string>());
  const scores=new Map<string,number>();
  const ranked:{media:Media;value:number}[]=[];
  for(let offset=0;offset<titles.length;offset+=512){
    if(signal.aborted)return {items:[],scores};
    for(const media of titles.slice(offset,offset+512)){
      const vector=lookup(index,media);
      if(!vector||titleAliases(media).some(alias=>signals.seen.has(alias)))continue;
      const affinity=interests.length?Math.max(...interests.map(interest=>Math.max(0,weightedDot(interest.vector,vector))*(.75+.25*Math.sqrt(interest.weight/interests[0].weight)))):0;
      const value=affinity*.82+.18*Math.min(1,(media.rating||0)/10)*Math.min(1,Math.log10((media.voteCount||50)+1)/3);
      scores.set(key(media),affinity);
      ranked.push({media,value});
    }
    if(offset+512<titles.length)await yieldFrame();
  }
  ranked.sort((a,b)=>b.value-a.value);
  // Keep the candidate budget bounded, reserving space for different interests.
  const neighbors=await remote;
  if(neighbors.size)ranked.sort((a,b)=>(b.value+Number(neighbors.has(key(b.media)))*.015)-(a.value+Number(neighbors.has(key(a.media)))*.015));
  const counts=new Map<string,number>();
  const tiers={popular:0,niche:0,gem:0};
  const budget={popular:180,niche:90,gem:30};
  const items:Media[]=[];
  const used=new Set<string>();
  function add(media:Media,quota:boolean){
    const family=recommendationFamily(media);
    const count=counts.get(family)??0;
    const tier=media.discoveryTier??"popular";
    if(items.length>=300||count>=150||used.has(key(media))||(quota&&tiers[tier]>=budget[tier]))return;
    tiers[tier]++;
    counts.set(family,count+1);
    used.add(key(media));
    items.push(media);
  }
  for(const {media} of ranked)add(media,true);
  if(items.length<300)for(const {media} of ranked)add(media,false);
  return {items,scores};
}
export function semanticScore(scores:ReadonlyMap<string,number>|undefined,media:Media){
  return scores?.get(key(media))??0;
}
