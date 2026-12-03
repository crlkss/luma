const fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {spawn,execFileSync}=require("node:child_process"),{once}=require("node:events"),{createServer}=require("node:net");
const {randomUUID}=require("node:crypto");
const roots=process.argv.slice(2,4).map(value=>path.resolve(value));
const count=Number(process.argv[4]||12);

async function measure(root){
 const data=await fs.mkdtemp(path.join(os.tmpdir(),"luma-bench-"));
 const listener=createServer().listen(0,"127.0.0.1");await once(listener,"listening");
 const port=listener.address().port;await new Promise(r=>listener.close(r));
 const web=path.join(root,"web"), control=randomUUID(), t=performance.now();
 const child=spawn(path.join(root,"runtime","node.exe"),[path.join(web,"server.js")],{cwd:web,windowsHide:true,stdio:"ignore",
  env:{...process.env,PORT:String(port),HOSTNAME:"127.0.0.1",NEXT_TELEMETRY_DISABLED:"1",
   MULTIVERSO_DATA_DIR:data,PRISMA_RELAY_CONTROL:control}});
 const done=once(child,"close");
 const request=(endpoint,ms)=>fetch("http://127.0.0.1:"+port+endpoint,
  {signal:AbortSignal.timeout(ms),headers:{"X-Prisma-Relay-Control":control}});
 try{
  while(performance.now()-t<10000&&child.exitCode===null){
   const response=await request("/api/desktop-ready",450).catch(()=>null);
   if(response?.status===204){
    const ready=Math.round(performance.now()-t);
    const stateStarted=performance.now();
    const snapshot=await request("/api/state",3000);
    if(!snapshot.ok||!(await snapshot.json()).profiles?.length)throw new Error("Profile picker not ready");
    const stateMs=Math.round(performance.now()-stateStarted);
    const statusBegan=performance.now();
    const status=await request("/api/status",3000);
    if(!status.ok||!(await status.json()).database)throw new Error("Database not ready");
    const statusMs=Math.round(performance.now()-statusBegan);
    const sample=execFileSync("powershell",["-NoProfile","-Command",
     `Get-Process -Id ${child.pid} | Select-Object CPU,WorkingSet64 | ConvertTo-Json -Compress`],{windowsHide:true,encoding:"utf8"});
    const processStats=JSON.parse(sample);
    return {ready,state:stateMs,status:statusMs,cpuMs:Math.round(processStats.CPU*1000),rssMiB:Math.round(processStats.WorkingSet64/1048576)};
   }
   await new Promise(r=>setTimeout(r,20));
  }
  throw Error("Desktop proof did not become ready");
 }finally{if(child.exitCode===null)child.kill();await done;await fs.rm(data,{recursive:true,force:true});}
}
(async()=>{
 const rows=roots.map((root,index)=>({root,version:index?"rc72":"rc71",samples:[]}));
 for(let i=0;i<count;i++)for(const row of (i%2?[...rows].reverse():rows))row.samples.push(await measure(row.root));
 console.log(JSON.stringify(rows.map(({version,samples})=>({version,samples})),null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
