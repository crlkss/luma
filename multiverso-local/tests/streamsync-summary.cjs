const fs=require("node:fs");
const path=require("node:path");

const file=process.argv[2];
if(!file)throw new Error("Indica la ruta de streamsync.jsonl");
const operation=process.argv[3];
const groups=new Map();
let invalid=0;

for(const suffix of [".3",".2",".1",""]){
  const fullPath=path.resolve(file+suffix);
  if(!fs.existsSync(fullPath))continue;
  for(const line of fs.readFileSync(fullPath,"utf8").split(/\r?\n/)){
    if(!line)continue;
    let event;
    try{event=JSON.parse(line);}catch{invalid++;continue;}
    if(operation&&event.operationId!==operation)continue;
    if(!Number.isFinite(event.ms))continue;
    const key=[event.event,event.origin,event.outcome].filter(Boolean).join("/");
    const samples=groups.get(key)||[];
    samples.push(event.ms);
    groups.set(key,samples);
  }
}

console.table([...groups].map(([event,samples])=>{
  samples.sort((a,b)=>a-b);
  const n=samples.length;
  return {event,n,mediana_ms:(samples[Math.floor((n-1)/2)]+samples[Math.floor(n/2)])/2,
    p95_ms:n>=20?samples[Math.ceil(n*.95)-1]:"–"};
}));
if(invalid){console.error(`Líneas JSONL inválidas: ${invalid}`);process.exitCode=1;}
