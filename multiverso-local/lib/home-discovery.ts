import type {Media, Platform} from "./types";
export {searchGenreCategories} from "./luma/catalog-search";

export type HomeDiscoveryCategory = {id:string;type:Media["type"];facet:string;title:string;limit?:number};
export const homeDiscoveryCategories = [
  {id:"top-100-movies",type:"movie",facet:"Mejor valoradas",title:"Top 100 · Películas",limit:100},
  {id:"top-100-shows",type:"tv",facet:"Mejor valoradas",title:"Top 100 · Series",limit:100},
  {id:"seasonal",type:"movie",facet:"De temporada",title:"De temporada"},
  {id:"true-stories",type:"movie",facet:"Historias reales",title:"Películas basadas en hechos reales"},
  {id:"cannes",type:"movie",facet:"Palma de Oro",title:"Cine de festivales · Palma de Oro"},
  {id:"action",type:"movie",facet:"Acción",title:"Películas de acción"},
  {id:"twists",type:"movie",facet:"Giros inesperados",title:"Giros inesperados"},
  {id:"strange-worlds",type:"tv",facet:"Realidades extrañas",title:"Realidades extrañas"},
  {id:"anime",type:"tv",facet:"Anime",title:"Anime"},
  {id:"comedy",type:"movie",facet:"Comedia",title:"Películas de comedia"},
  {id:"crime",type:"tv",facet:"Crimen",title:"Series de crimen"},
  {id:"thriller",type:"movie",facet:"Suspenso",title:"Thrillers y suspenso"},
  {id:"kdrama",type:"tv",facet:"K-dramas",title:"K-dramas"},
  {id:"scifi",type:"movie",facet:"Ciencia ficción",title:"Películas de ciencia ficción"},
  {id:"animation",type:"tv",facet:"Animación",title:"Series de animación"},
  {id:"horror",type:"movie",facet:"Terror",title:"Películas de terror"},
  {id:"drama",type:"tv",facet:"Drama",title:"Series de drama"},
  {id:"family",type:"movie",facet:"Familia",title:"Películas para toda la familia"},
  {id:"documentary",type:"tv",facet:"Documentales",title:"Series documentales"},
  {id:"adventure",type:"movie",facet:"Aventura",title:"Películas de aventura"},
  {id:"top-tv",type:"tv",facet:"Mejor valoradas",title:"Series mejor valoradas"},
  {id:"romance",type:"movie",facet:"Romance",title:"Películas románticas"},
  {id:"mystery",type:"tv",facet:"Misterio",title:"Series de misterio"},
  {id:"fantasy",type:"movie",facet:"Fantasía",title:"Películas de fantasía"},
  {id:"tv-comedy",type:"tv",facet:"Comedia",title:"Series de comedia"},
  {id:"top-movie",type:"movie",facet:"Mejor valoradas",title:"Películas mejor valoradas"},
  {id:"tv-scifi",type:"tv",facet:"Ciencia ficción",title:"Series de ciencia ficción y fantasía"},
] satisfies HomeDiscoveryCategory[];

export function seasonalCollection(date=new Date()){
  const month=Number(new Intl.DateTimeFormat("es-MX",{timeZone:"America/Mexico_City",month:"numeric"}).format(date));
  if(month===10)return {title:"Noches de Halloween",keywords:"3335"};
  if(month===11||month===12||month===1)return {title:"Cine para Navidad",keywords:"207317"};
  if(month===2)return {title:"Películas para San Valentín",keywords:"160404"};
  if(month>=6&&month<=8)return {title:"Historias de verano",keywords:"14714"};
  return {title:"Aventuras para el fin de semana",keywords:"",genres:"12"};
}

export function platformCollections(platform:Platform,name:string):HomeDiscoveryCategory[]{
  const row=(type:Media["type"],facet:string,title:string):HomeDiscoveryCategory=>({id:`${type}:${facet}`,type,facet,title});
  const brands:Record<Platform,HomeDiscoveryCategory[]>={
    netflix:[row("tv","K-dramas","K-dramas"),row("tv","Crimen","Crimen y misterio"),row("movie","Historias reales","Basadas en hechos reales")],
    disney:[row("movie","MARVEL","Marvel"),row("tv","MARVEL","Series de Marvel"),row("movie","PIXAR","Pixar"),row("tv","STAR WARS","Star Wars"),row("tv","NATIONAL GEOGRAPHIC","National Geographic")],
    prime:[row("movie","Amazon MGM","Amazon MGM"),row("tv","Ciencia ficción","Ciencia ficción"),row("movie","Suspenso","Thrillers y suspenso")],
    hbo:[row("tv","HBO","Series de HBO"),row("movie","DC","DC"),row("tv","DC","Series de DC"),row("movie","Warner Bros.","Warner Bros.")],
    paramount:[row("tv","SHOWTIME","SHOWTIME"),row("tv","Nickelodeon","Nickelodeon"),row("tv","CBS","Series de CBS"),row("movie","Acción","Películas de acción")],
  };
  return [row("tv","Mejor valoradas",`Mejores series de ${name}`),
    row("movie","Mejor valoradas",`Mejores películas de ${name}`),...brands[platform]];
}
