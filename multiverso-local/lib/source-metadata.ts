import type {Source} from './types';

export function sourceMetadata(s:any):Partial<Source> {
 const text=[s.name,s.title,s.description,s.behaviorHints?.filename].filter(Boolean).join(" ");
 const languages:string[]=[];
 if(/español|spanish|latino|castellano|latam|🇪🇸|🇲🇽|🇦🇷|🇨🇴|🇨🇱|\bes[-_. ]?(?:mx|es|419)\b|\bspa\b/i.test(text)) languages.push("es");
 if(/\b(?:latino|latam|lat)\b|🇲🇽|🇦🇷|🇨🇴|🇨🇱|\bes[-_. ]?(?:mx|419)\b/i.test(text)) languages.push("es-419");
 if(/castellano|castilian|🇪🇸|\bes[-_. ]?es\b/i.test(text)) languages.push("es-ES");
 if(/english|inglés|🇬🇧|🇺🇸|\beng\b/i.test(text)) languages.push("en");
 if(/japanese|japonés|🇯🇵|\bjpn\b/i.test(text)) languages.push("ja");
 for(const [lang,pattern] of [
   ["fr", /french|français|🇫🇷|\bfra\b/i], ["de", /german|deutsch|🇩🇪|\bdeu\b/i],
   ["it", /italian|italiano|🇮🇹|\bita\b/i], ["pt", /portuguese|português|🇵🇹|🇧🇷|\bpor\b/i],
   ["ko", /korean|🇰🇷|\bkor\b/i], ["fr", /\bvff\b/i], ["ja", /\bjap\b/i], ["ru", /russian|\brus\b/i],
 ] as const) if(pattern.test(text)) languages.push(lang);
 const sizeMatch=text.match(/(\d+(?:[.,]\d+)?)\s*(GiB|MiB|TiB|GB|MB|TB)/i);
 const sizeLabel=sizeMatch?`${sizeMatch[1]} ${sizeMatch[2]}`:undefined;
 const sizeBytes=Number(s.behaviorHints?.videoSize || s.size) || (sizeMatch?Number(sizeMatch[1].replace(",","."))*Math.pow(1024,/T/i.test(sizeMatch[2])?4:/G/i.test(sizeMatch[2])?3:2):undefined);
 const peers = s.seeders ?? text.match(/(?:👤|seeders?[: ]*)\s*(\d+)/i)?.[1];
 return {sizeBytes,sizeLabel,quality:Number(text.match(/\b(2160|1440|1080|720|576|480|360)p\b/i)?.[1])||(/\b4k\b/i.test(text)?2160:undefined),languages:[...new Set(languages)],seeders:peers!==undefined&&Number.isFinite(Number(peers))?Number(peers):undefined,filename:s.behaviorHints?.filename || ((typeof s.title==='string'?s.title:undefined)?.split("\n")[0]?.match(/\.(mp4|mkv|webm)$/i)?s.title.split("\n")[0]:undefined),trackers:(Array.isArray(s.sources)?s.sources:[]).filter((t:unknown)=>typeof t==="string"&&t.startsWith("tracker:"))};
}
