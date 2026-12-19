import type {Media} from "./types";
import {isWesternTv} from "./luma/catalog-programs";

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
