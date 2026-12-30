import type {Media} from "../types";
import {canonicalTitle,genreSearchCategories} from "./catalog-search";
import {recommendationFamily,recommendationIntent,titleAliases,type recommendationSignals} from "./taste-ranking";

type Turn={role:"assistant"|"user";text:string;items?:Media[]};
const order=["primer","segund","tercer","cuart","quint"];

export function lumineRequest(value:string,history:Turn[]){
  const previous=[...history].reverse().find(turn=>turn.role==="assistant"&&turn.items?.length)?.items??[];
  const normalized=canonicalTitle(value).normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase();
  const intentNow=recommendationIntent(value);
  const explicit=genreSearchCategories(value);
  const subject=value.match(/(?:^|\s)(?:como|parecid[oa]s? a|similar(?:es)? a|de qu[eé] trata|sinopsis de|sobre|qu[eé] opinas de)\s+(.+?)(?:\s+(?:pero|sin|excepto)\b|[.!?;,]|$)/i)?.[1]?.trim();
  const similar=/\b(?:como|parecid[oa]s?|similar(?:es)?)\b/i.test(normalized);
  const followUp=/\b(?:m[aá]s opciones|otra(?:s)?|otro(?:s)?|m[aá]s as[ií]|algo as[ií]|como es[ao])\b/i.test(value);
  const newCategory=!!explicit.length||!!intentNow.family||!!intentNow.include.length;
  const continuation=!!previous.length&&!subject&&!newCategory&&followUp;
  const keep=continuation?[...history].reverse().find(turn=>turn.role==="user"&&(
    genreSearchCategories(turn.text).length>0||/\b(?:como|parecid|recomi|pelicula|serie|anime|drama)/i.test(turn.text)
  ))?.text:undefined;
  const ordinal=order.findIndex(word=>new RegExp("\\b"+word+"[a-z]*\\b").test(normalized));
  const pointed=ordinal>=0?previous[ordinal]:undefined;
  const suggestions=similar||followUp||newCategory||(/\b(?:recomiend\w*|sugie\w*|algo|ver|sugere\w*)\b/.test(normalized)&&!/^de que trata/.test(normalized));
  const text=keep?keep+" "+value:value;
  const intent=recommendationIntent(text);
  const plainTitle=!suggestions&&!intent.family&&normalized.split(/\s+/).length<=7&&!/[?¿]/.test(value)&&!/\b(hola|gracias|buenas|adios|perfecto)\b/.test(normalized);
  const exclude=new Set(suggestions?history.filter(turn=>turn.role==="assistant").flatMap(turn=>(turn.items??[]).flatMap(titleAliases)):[]);
  return {subject:subject||(plainTitle&&!pointed?value:""),prompt:text,suggestions,explicit:newCategory,
    reference:pointed??(continuation&&similar?previous[0]:undefined),exclude,previous};
}

export function lumineTaste(signals:ReturnType<typeof recommendationSignals>){
  const labels={anime:"Anime",kdrama:"K-dramas",movie:"Películas",tv:"Series","adult-animation":"Animación adulta","family-animation":"Animación familiar",animation:"Animación"};
  const scores=new Map<keyof typeof labels,number>();
  for(const {media,weight} of signals.positive){
    const family=recommendationFamily(media);
    scores.set(family,(scores.get(family)??0)+weight);
  }
  return [...scores].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([family])=>labels[family]);
}
