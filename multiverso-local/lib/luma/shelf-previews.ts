import type {Media} from "../types";
import {hasReleased} from "./catalog-programs";
import {titleAliases} from "./taste-ranking";

export function shelfKeys(items:readonly Media[]){
  return new Set(items.flatMap(titleAliases));
}

export function distinctShelf(items:readonly Media[],reserved:ReadonlySet<string>,limit=12){
  const used=new Set(reserved);
  const preview:Media[]=[];
  for(const item of items){
    if(!item.poster||!hasReleased(item))continue;
    const ids=titleAliases(item);
    if(ids.some(id=>used.has(id)))continue;
    preview.push(item);
    for(const id of ids)used.add(id);
    if(preview.length===limit)break;
  }
  return preview;
}
