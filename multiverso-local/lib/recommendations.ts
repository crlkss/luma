import {mediaKey,type Media,type Progress,type WatchNote} from "./types";
import {catalogProgram,isWesternTv} from "./luma/catalog-programs";

type Seed = {media:Media; weight:number; title:string};
export type RecommendationRow = {id:string; title:string; items:Media[]};

export function tasteSeeds(progress:Progress[], notes:WatchNote[], watchlist:Media[], now=Date.now()){
  const ratings=new Map(notes.map(note=>[note.key,note.rating]));
  const scored=new Map<string,Seed>();
  for(const record of progress){
    const media=record.media;
    const key=mediaKey(media);
    const rating=ratings.get(key);
    const completion=record.duration>0?record.seconds/record.duration:0;
    if(completion<.3||rating!=null&&rating<6||media.id<1||catalogProgram(media))continue;
    const months=Math.max(0,(now-Date.parse(record.updatedAt))/2_592_000_000)||0;
    const weight=Math.min(completion,1)*3+(rating??0)/4+2/(1+months);
    if(weight>(scored.get(key)?.weight??0)){
      scored.set(key,{media,weight,title:`Porque viste ${media.title}`});
    }
  }
  for(const media of watchlist){
    const key=mediaKey(media);
    const rating=ratings.get(key);
    if(scored.has(key)||rating==null||rating<7.5||media.id<1||catalogProgram(media))continue;
    scored.set(key,{media,weight:rating/3,title:`Porque te gustó ${media.title}`});
  }
  return [...scored.values()].sort((a,b)=>b.weight-a.weight).slice(0,3);
}

function releaseWeight(media:Media,year:number){
  const release=Number(media.year);
  if(!Number.isInteger(release)||release<1880||release>year)return .72;
  const age=year-release;
  return .45+.55/(1+Math.max(0,age-3)/7);
}

export function recommendationGenreAffinity(seed:Media,candidate:Media){
  if(seed.type!==candidate.type)return 0;
  // Recommendation shelves use the Western catalog selected for Mexico.
  // Asian catalog remains reachable from its explicit Anime/K-drama shelves.
  const animeSeed=seed.type==="tv"&&seed.originalLanguage==="ja"&&seed.genres?.includes(16);
  const kDramaSeed=seed.type==="tv"&&seed.originalLanguage==="ko"&&seed.genres?.includes(18);
  if(seed.type==="tv"&&!animeSeed&&!kDramaSeed&&!isWesternTv(candidate))return 0;
  const wanted=new Set((seed.genres||[]).filter(id=>id!==10763&&id!==10764&&id!==10767));
  const offered=new Set((candidate.genres||[]).filter(id=>id!==10763&&id!==10764&&id!==10767));
  if(animeSeed&&
    (candidate.originalLanguage!=="ja"||!candidate.genres?.includes(16)))return 0;
  if(kDramaSeed&&(candidate.originalLanguage!=="ko"||!candidate.genres?.includes(18)))return 0;
  if(!wanted.size||!offered.size)return .15;
  const shared=[...wanted].filter(id=>offered.has(id)).length;
  if(!shared)return 0;
  return shared/Math.sqrt(wanted.size*offered.size);
}

export function recommendationRows(seeds:Seed[], suggestions:Media[][], progress:Progress[],year=new Date().getFullYear()){
  const seen=new Set(progress.filter(record=>record.seconds>0).map(record=>mediaKey(record.media)));
  const rows:RecommendationRow[]=[];
  const blended=new Map<string,{media:Media;score:number}>();
  for(const [index,seed] of seeds.entries()){
    const items:{media:Media;score:number}[]=[];
    const added=new Set<string>();
    for(const [position,media] of (suggestions[index]??[]).entries()){
      const key=mediaKey(media);
      const affinity=recommendationGenreAffinity(seed.media,media);
      if(seen.has(key)||seeds.some(seed=>mediaKey(seed.media)===key)||!media.poster||added.has(key)||catalogProgram(media)||affinity<.12)continue;
      added.add(key);
      const score=(releaseWeight(media,year)+affinity*1.5)/(1+position/25);
      blended.set(key,{media,score:seed.weight*score+(blended.get(key)?.score??0)});
      items.push({media,score});
    }
    if(items.length)rows.push({id:mediaKey(seed.media),title:seed.title,items:items.sort((a,b)=>b.score-a.score).map(item=>item.media)});
  }
  const used=new Set<string>();
  const forYou=[...blended.values()].sort((a,b)=>b.score-a.score).slice(0,10).map(({media})=>media);
  if(forYou.length>=8&&blended.size>=16){
    for(const media of forYou)used.add(mediaKey(media));
    rows.unshift({id:"for-you",title:"Para ti",items:forYou});
  }
  return rows.flatMap(row=>{
    if(row.id==="for-you")return [row];
    const items=row.items.filter(item=>!used.has(mediaKey(item))).slice(0,14);
    for(const media of items)used.add(mediaKey(media));
    return items.length?[{...row,items}]:[];
  });
}
