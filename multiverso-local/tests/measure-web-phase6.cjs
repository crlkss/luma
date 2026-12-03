const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const net=require('node:net');
const {setTimeout:wait}=require('node:timers/promises');

async function freePort(){
 const socket=net.createServer();
 await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
 const {port}=socket.address();
 await new Promise(resolve=>socket.close(resolve));
 return port;
}
async function measure(root,version){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'prisma-web-phase6-'));
 const web=path.join(root,'web'),entry=path.join(web,'server.js');
 const port=await freePort();
 const origin='http://127.0.0.1:'+port;
 const secret=require('node:crypto').randomUUID();
 const begin=performance.now();
 const child=spawn(path.join(root,'runtime/node.exe'),[entry],{cwd:web,windowsHide:true,stdio:'ignore',
   env:{...process.env,PORT:String(port),HOSTNAME:'127.0.0.1',NEXT_TELEMETRY_DISABLED:'1',
     MULTIVERSO_DATA_DIR:directory,PRISMA_RELAY_CONTROL:secret}});
 const closed=new Promise(resolve=>child.once('close',resolve));
 let webMs,proofMs;
 try{
   while(performance.now()-begin<6000&&child.exitCode===null){
     const probe=async endpoint=>fetch(origin+endpoint,{signal:AbortSignal.timeout(340),
       headers:{'X-Prisma-Relay-Control':secret}}).catch(()=>null);
     const [root,proof]=await Promise.all([webMs?null:probe('/api/status'),
       version==='0.5.56'&&!proofMs?probe('/api/desktop-ready'):null]);
     if(root?.ok&&(await root.json()).database)webMs=Math.round(performance.now()-begin);
     if(proof?.status===204)proofMs=Math.round(performance.now()-begin);
     if(webMs&&(version!=='0.5.56'||proofMs))break;
     await wait(35);
   }
 }finally{if(child.exitCode===null)child.kill();await closed;}
 assert.ok(webMs&&((version!=='0.5.56')||proofMs));
 return {version,webMs,proofMs:proofMs??null,remaining:child.exitCode===null&&child.signalCode===null?1:0};
}
async function run(){
 const base=process.argv[2];
 const current=path.resolve(__dirname,'../desktop/release/win-unpacked/resources');
 const out=process.argv[3];
 const rows=[];
 for(let attempt=0;attempt<3;attempt++){
   for(const [version,root] of attempt%2?[['0.5.56',current],['0.5.47',base]]:[['0.5.47',base],['0.5.56',current]]){
     const row=await measure(root,version);
     rows.push(row);console.log(JSON.stringify(row));
   }
 }
 await fs.writeFile(out,JSON.stringify(rows,null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
