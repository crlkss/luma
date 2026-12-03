import {trackLanguage} from "./track-language.cjs";

export type SubtitleCandidate = {
 id:number; language:string; release?:string; fileName?:string; fps?:number;
 hashMatch?:boolean; hearingImpaired?:boolean; downloads?:number;
};

export function rankSubtitleCandidates(items:SubtitleCandidate[],language:string|undefined,video?:{name?:string;fps?:number}){
 const words=(value:string)=>new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter(word=>word.length>=3));
 const sourceWords=words(video?.name||"");
 function score(item:SubtitleCandidate){
   const release=item.release||item.fileName||"";
   const match=[...words(release)].filter(word=>sourceWords.has(word)).length;
   return (item.hashMatch?100:0)+Math.min(match,8)*3+
     (item.fps&&video?.fps&&Math.abs(item.fps-video.fps)<.03?8:0)+
     (!item.hearingImpaired?3:0)+(/\.(srt|vtt)$/i.test(item.fileName||"")?2:0)-
     (/\b(forced|signs.only|partial|sample)\b/i.test(release)?20:0)+Math.min(4,Math.log10(1+Math.max(0,item.downloads||0)));
 }
 return items.filter(item=>Number.isSafeInteger(item.id)&&item.id>0&&(!language||trackLanguage(item.language)===language))
   .sort((a,b)=>score(b)-score(a));
}

function cueAlignment(body:string){
 const tag=[...body.matchAll(/\{[^{}]*?\\an([1-9])(?!\d)[^{}]*\}/gi)].at(-1);
 if(!tag)return "";
 const alignment=Number(tag[1])-1;
 // Dialogue stays centered horizontally, while top/middle/bottom cue placement is preserved.
 return " line:"+[92,50,8][Math.floor(alignment/3)]+"% position:50% align:center";
}
function positionedVtt(text:string){
 return text.split(/\n{2,}/).map(block=>{
   if(/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block))return block;
   const lines=block.split("\n");
   const timing=lines.findIndex(line=>/^\s*[\d:.]+\s+-->\s+[\d:.]+/.test(line));
   if(timing<0)return block;
   const body=lines.slice(timing+1).join("\n");
   const alignment=cueAlignment(body);
   if(!alignment)return block;
   const clean=body.replace(/\{[^{}]*\\an[1-9](?!\d)[^{}]*\}/gi,"");
   return [...lines.slice(0,timing),lines[timing].replace(/\s+(?:line|position|align):\S+/g,"")+alignment,clean].join("\n");
 }).join("\n\n");
}

export function subtitleVtt(input:string):string {
 const value=input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim();
 if(value.startsWith("WEBVTT"))return positionedVtt(value)+"\n";
 if(/^\s*<!doctype|^\s*<html/i.test(value))throw new Error("El proveedor devolvió una página, no subtítulos");
 if(/\[Events\]/i.test(value)){
  const section=value.split(/\[Events\]/i)[1].split(/\n\[/)[0];
  const columns=(section.match(/^Format:\s*(.+)$/mi)?.[1]||"Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text").split(",").map(s=>s.trim().toLowerCase());
  const start=columns.indexOf("start"),end=columns.indexOf("end"),text=columns.indexOf("text");
  if(start<0||end<0||text<0)throw new Error("Formato ASS/SSA no reconocido");
  const stamp=(s:string)=>{const m=s.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/);if(!m)throw new Error("Tiempo de subtítulo no válido");return `${m[1].padStart(2,"0")}:${m[2]}:${m[3]}.${m[4].padEnd(3,"0")}`;};
  const cues=section.split("\n").filter(line=>/^Dialogue:/i.test(line)).map(line=>{
   const parts=line.replace(/^Dialogue:\s*/i,"").split(",");
   const raw=parts.slice(text).join(",");
   const alignment=cueAlignment(raw);
   const body=raw.replace(/\{[^}]*\}/g,"").replace(/\\[Nn]/g,"\n").replace(/\\h/g," ").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
   return `${stamp(parts[start]||"")} --> ${stamp(parts[end]||"")}${alignment}\n${body}`;
  });
  if(!cues.length)throw new Error("El archivo no contiene diálogos de texto");
  return "WEBVTT\n\n"+cues.join("\n\n")+"\n";
 }
 if(!/\d{1,2}:\d{2}(?::\d{2})?[,.]\d{3}\s+-->/.test(value))throw new Error("Subtítulo no compatible: usa VTT, SRT, ASS o SSA de texto");
 return "WEBVTT\n\n"+positionedVtt(value.replace(/^(\s*[\d:]+),(\d{3})(\s+-->\s+[\d:]+),(\d{3})/gm,"$1.$2$3.$4"))+"\n";
}
