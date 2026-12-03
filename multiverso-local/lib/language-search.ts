import { trackLanguage, trackLanguagePriority } from "./track-language.cjs";

const keywords: Record<string,string[]> = {
  "es-419":["latino","lat","dual"], "es-ES":["castellano","esp","spanish"],
  es:["spanish","español","dual"], fr:["vff","french","multi"],
  de:["ger","german","multi"], ja:["jpn","japanese","dual audio"],
  en:["english","eng","dual audio"], it:["italian","ita","multi"], pt:["portuguese","por","dual"],
  ko:["korean","kor","multi"], zh:["mandarin","chi","multi"], ru:["russian","rus","multi"],
};

export function languageSearchWords(language: string) {
  return keywords[trackLanguage(language)] || ["multi","dual audio"];
}

export function isMultiAudio(text: string) {
  return /\b(?:dual(?:[ ._-]+audio)?|multi(?:[ ._-]*audio|dub|lingual)?|tri[ ._-]*audio)\b/i
    .test(text.replace(/\b(?:multi|dual)[ ._-]+(?:subs?|subtitles)\b/gi,""));
}

export function hasMultiAudio(source:{name:string;filename?:string;languages?:string[]}){
  const languages=new Set((source.languages||[]).map(code=>trackLanguage(code).split("-")[0]).filter(code=>code!=="und"));
  return languages.size>=2||isMultiAudio(`${source.name} ${source.filename||""}`);
}

export function russianEdition(source:{name:string;filename?:string;languages?:string[];provider?:string;origins?:string[]}, language?:string) {
  if(language?.toLowerCase().split("-")[0]==="ru")return 0;
  const text=`${source.name} ${source.filename||""}`;
  const languages=new Set((source.languages||[]).map(code=>trackLanguage(code)).filter(code=>code!=="und"));
  if(hasMultiAudio(source)||[...languages].some(code=>code!=="ru"))return 0;
  const explicit=languages.has("ru")||/\b(?:russian|rus|rusdub|mvo|dvo|l1|l2)\b|русск|озвучк|дубляж|🇷🇺/iu.test(text);
  if(explicit)return 2;
  const providers=source.origins?.length?source.origins:[source.provider||""];
  return providers.every(name=>/^(?:rutor|rutracker|noname club|megapeer|rintor\.net|newstudio|torrent-pirat)$/i.test(name))||/\p{Script=Cyrillic}/u.test(text)?1:0;
}

export function releaseAudioHint(source: {name:string;filename?:string;languages?:string[];audioHint?:string}, language?:string) {
  const advertised=source.languages||[];
  if(language&&advertised.includes(language))return 3;
  if(language&&(advertised.some(code=>trackLanguagePriority(language,code)>0)||source.audioHint===language||
      source.audioHint&&trackLanguagePriority(language,source.audioHint)>0))return 2;
  return hasMultiAudio(source)?1:0;
}
