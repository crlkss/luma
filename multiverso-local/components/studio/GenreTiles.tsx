import {ChevronDown,ChevronRight} from "lucide-react";
import {searchGenreCategories,type HomeDiscoveryCategory} from "@/lib/home-discovery";

const tiles=[
  {id:"anime",facet:"Anime",type:"tv",title:"Anime",description:"Animación japonesa",tone:"violet",
    glyph:"m12 2.8 1.6 6.9 6.9 1.6-6.9 1.6L12 20l-1.6-7.1L3.5 11.3l6.9-1.6zm6-1 1 3.2 3.2 1L19 7l-1 3.2-1-3.2L14 6l3-1z"},
  {id:"kdrama",facet:"K-dramas",type:"tv",title:"K-dramas",description:"Historias de Corea",tone:"rose",
    glyph:"M5 7c0-3 4-4 7 0 3-4 7-3 7 0 0 4.5-7 10-7 10S5 11.5 5 7Zm2 12h3m4 0h3"},
  {id:"action",facet:"Acción",type:"movie",title:"Acción",description:"Heroísmo y adrenalina",tone:"amber",
    glyph:"M14.5 3 6 12.5h5.5L9.5 21 19 10.5h-6Zm-10 2.5H8m-5 13h3.5"},
  {id:"comedy",facet:"Comedia",type:"movie",title:"Comedia",description:"Películas para reír",tone:"teal",
    glyph:"M4.5 10c0-4.4 3.1-6.8 7.5-6.8s7.5 2.4 7.5 6.8c0 5-3.8 9-7.5 10-3.7-1-7.5-5-7.5-10Zm4-1.2h.1m6.8 0h.1M8.4 12.7c2 2.7 5.2 2.7 7.2 0"},
  {id:"scifi",facet:"Ciencia ficción",type:"tv",title:"Ciencia ficción",description:"Futuros y otros mundos",tone:"blue",
    glyph:"M7 18a7 7 0 1 1 12-5.5M4 16c2.2-3.1 8.5-6.1 14-6.4 2 0 2.7.5 2.2 1.3-1.8 3-9.5 6.3-14.4 6.1"},
  {id:"thriller",facet:"Suspenso",type:"movie",title:"Suspenso",description:"Historias con tensión",tone:"slate",
    glyph:"M16 3a7 7 0 1 0 5 10 8 8 0 0 1-5-10ZM4 20h8m3 0h3m2 0h.1"},
  {id:"drama",facet:"Drama",type:"tv",title:"Drama",description:"Personajes que se quedan",tone:"plum",
    glyph:"M5 5h14v12l-7 4-7-4Zm3 5h2m4 0h2m-7 4 3 1.5 3-1.5"},
  {id:"horror",facet:"Terror",type:"movie",title:"Terror",description:"Noches de miedo",tone:"ember",
    glyph:"M3 12c4-6 14-6 18 0-4 6-14 6-18 0Zm9-2.4a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Zm0-6v2m0 12.8v2"},
] as const;

export default function GenreTiles({onBrowse}:{onBrowse:(category:HomeDiscoveryCategory)=>void}){
  return <section aria-labelledby="luma-genre-heading">
    <h2 id="luma-genre-heading">Explorar géneros</h2>
    <div className="luma-genre-tiles">{tiles.map(({glyph,tone,description,...category})=>
      <button type="button" key={category.id} data-tone={tone} onClick={()=>onBrowse(category)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65"
          strokeLinecap="round" strokeLinejoin="round"><path d={glyph}/></svg>
        <span><strong>{category.title}</strong><small>{description}</small></span><ChevronRight size={17} aria-hidden="true"/>
      </button>)}</div>
    <details className="luma-more-genres"><summary>Todos los géneros <ChevronDown size={16} aria-hidden="true"/></summary>
      <div className="search-genres">{searchGenreCategories.map(category=>
        <button type="button" key={category.id} onClick={()=>onBrowse(category)}>{category.title}<ChevronRight size={16}/></button>)}</div>
    </details>
  </section>;
}
