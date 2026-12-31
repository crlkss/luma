import type {Media} from "../types";
import {titleAliases} from "./taste-ranking";
const storageKey=(profile:string)=>"luma:recommendation-hidden:"+profile;
export function readHiddenRecommendations(profile:string){
  try{
    const values=JSON.parse(localStorage.getItem(storageKey(profile))??"[]");
    return new Set<string>(Array.isArray(values)?values.filter(value=>typeof value==="string"):[]);
  }catch{return new Set<string>();}
}
export function hideRecommendation(profile:string,media:Media){
  const hidden=readHiddenRecommendations(profile);
  titleAliases(media).forEach(alias=>hidden.add(alias));
  try{localStorage.setItem(storageKey(profile),JSON.stringify([...hidden].slice(-1000)));}catch{}
  if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("luma:recommendation-feedback",{detail:{profile}}));
  return hidden;
}
export function restoreRecommendation(profile:string,media:Media){
  const hidden=readHiddenRecommendations(profile);
  titleAliases(media).forEach(alias=>hidden.delete(alias));
  try{localStorage.setItem(storageKey(profile),JSON.stringify([...hidden]));}catch{}
  if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("luma:recommendation-feedback",{detail:{profile}}));
  return hidden;
}
