import {useRef,useState} from "react";

export function redactDiagnostic(value:string){
 return value.replace(/https?:\/\/[^\s<>"]+/gi,address=>{try{return new URL(address).origin;}catch{return "[enlace]";}})
  .replace(/\b(?:Bearer\s+|(?:token|apikey|api_key|authorization|password|pin)[=:]\s*)[^\s,;]+/gi,"[credencial]")
  .replace(/[\r\n]/g," ").slice(0,800);
}
export function usePlaybackDiagnosis(title:string,playKey:string,sourceDiagnostics?:string[]){
 const [diagnosisCopy,setDiagnosisCopy]=useState("");
 const diagnosis=useRef<string[]>([]);const diagnosisId=useRef("");
 const startDiagnosis=()=>{diagnosisId.current||=crypto.randomUUID().slice(0,8);};
 function recordDiagnosis(code:string,detail?:string){
   diagnosis.current.push(`${new Date().toISOString()} ${redactDiagnostic(code)}${detail?" · "+redactDiagnostic(detail):""}`);
   if(diagnosis.current.length>65)diagnosis.current.shift();
 }
 function diagnosisText(){return [`Luma Web · diagnóstico ${diagnosisId.current}`,`Título: ${title} (${playKey})`,navigator.userAgent,...(sourceDiagnostics??[]).filter(line=>/PROXY-[A-Z]/.test(line)).map(redactDiagnostic),...diagnosis.current].join("\n");}
 async function copyDiagnosis(){const report=diagnosisText();try{await navigator.clipboard.writeText(report);setDiagnosisCopy("Diagnóstico copiado");}catch{setDiagnosisCopy(report);}}
 return {diagnosisCopy,startDiagnosis,recordDiagnosis,copyDiagnosis};
}
