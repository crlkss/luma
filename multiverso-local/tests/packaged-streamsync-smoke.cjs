const assert=require('node:assert/strict');
const {mkdtempSync,readFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {createServer}=require('node:net');
const {setTimeout:wait}=require('node:timers/promises');
const {DatabaseSync}=require('node:sqlite');

async function main(){
 const root=path.resolve(__dirname,'../desktop/release/win-unpacked/resources');
 const {randomUUID}=require('node:crypto');
 const control=randomUUID();
 const renewableKey='movie:9000000000200';
 let refreshes=0;
 const catalog=require('node:http').createServer((req,res)=>{
   const q=new URL(req.url,'http://local').searchParams;
   const key=q.get('key');
   const requested=q.get('resource');
   if(q.get('refresh')==='1')refreshes++;
   const streams=key===renewableKey&&requested==='fixture-resource'?[{
     resourceId:requested,url:'https://example.invalid/rotated.mp4',format:'mp4',
   }]:[];
   res.end(JSON.stringify({key,renewal:'catalog-resolve-v1',streams}));
 });
 await new Promise(resolve=>catalog.listen(0,'127.0.0.1',resolve));
 const directory=mkdtempSync(path.join(tmpdir(),'prisma-packaged-smoke-'));
 const db=new DatabaseSync(path.join(directory,'multiverso.sqlite'));
 db.exec('CREATE TABLE documents(namespace TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(namespace,id))');
 const put=db.prepare("INSERT INTO documents VALUES('providers',?,?,?)");
 for(const tail of [4181,4182,4183,4184,4190,4191,4192,4193,4194,4195,4196]){
   const id='943f5671-9627-433f-87db-1f11b8bb'+tail;
   put.run(id,JSON.stringify({id,name:'disabled fixture',kind:'stremio',enabled:false}),Date.now());
 }
 const key='movie:9000000000100';
 put.run('fixture',JSON.stringify({id:'fixture',kind:'direct',name:'Local test',mediaKey:key,enabled:true,url:'http://127.0.0.1/local-fixture.mp4',priority:10}),Date.now());
 put.run('renewable',JSON.stringify({id:'renewable',kind:'catalog-http',name:'Renewal fixture',enabled:true,
   url:'http://127.0.0.1:'+catalog.address().port+'/catalog',priority:10}),Date.now());
 db.close();
 const listen=createServer();
 await new Promise(resolve=>listen.listen(0,'127.0.0.1',resolve));
 const port=listen.address().port;
 await new Promise(resolve=>listen.close(resolve));
 const origin='http://127.0.0.1:'+port;
 const server=spawn(path.join(root,'runtime','node.exe'),[path.join(root,'web','server.js')],{windowsHide:true,stdio:'ignore',
   env:{...process.env,PORT:String(port),HOSTNAME:'127.0.0.1',MULTIVERSO_DATA_DIR:directory,PRISMA_RELAY_CONTROL:control,NEXT_TELEMETRY_DISABLED:'1'}});
 const closed=new Promise(resolve=>server.once('close',resolve));
 try{
   let status;
   for(let i=0;i<80;i++){
     status=await fetch(origin+'/api/status',{signal:AbortSignal.timeout(250)})
       .then(response=>response.ok?response.json():null).catch(()=>null);
     if(status?.database===true)break;
     if(server.exitCode!==null)throw new Error('El servidor empaquetado se cerró');
     await wait(25);
   }
   assert.ok(status,'El servidor empaquetado no respondió');
   assert.equal(status.database,true);
   const state=await fetch(origin+'/api/state',{signal:AbortSignal.timeout(3000)});
   assert.equal(state.status,200);
   assert.deepEqual((await state.json()).profiles.map(profile=>profile.name),['Mi perfil']);
   const foreign=await fetch(origin+'/api/desktop-ready',{signal:AbortSignal.timeout(3000),headers:{Origin:'https://invalid.example','X-Prisma-Relay-Control':control}});
   assert.equal(foreign.status,403);
   const document=await fetch(origin+'/',{signal:AbortSignal.timeout(3000)});
   assert.equal(document.status,200);
   const scripts=html=>[...new Set(html.match(/\/_next\/static\/[^"'\s]+\.js/g))].sort();
   const expected=scripts(readFileSync(path.join(root,'web','.next','server','app','index.html'),'utf8'));
   assert.ok(expected.length,'La compilación web debe incluir scripts en el inicio');
   assert.deepEqual(scripts(await document.text()),expected,'El servidor debe mostrar el inicio de la compilación empaquetada');
   const ready=token=>fetch(origin+'/api/desktop-ready',{signal:AbortSignal.timeout(2000),
     headers:token?{'X-Prisma-Relay-Control':token}:{}});
   assert.equal((await ready(null)).status,403);
   assert.equal((await ready(control)).status,204);
   const result=await fetch(origin+'/api/resolve',{method:'POST',headers:{accept:'application/x-ndjson','content-type':'application/json'},
     body:JSON.stringify({key,type:'movie',title:'Local test'}),signal:AbortSignal.timeout(3000)});
   assert.ok(result.ok);
   const events=(await result.text()).trim().split('\n').map(line=>JSON.parse(line));
   assert.ok(events.some(evt=>evt.done===false&&evt.sources.some(source=>source.id==='fixture')));
   assert.equal(events.at(-1).done,true);
   assert.deepEqual(events.at(-1).sources.map(source=>source.id),['fixture']);
   const metrics=await (await fetch(origin+'/api/provider-health',{signal:AbortSignal.timeout(2000)})).json();
   assert.ok(metrics.metrics.some(row=>row.provider==='fixture'&&row.event==='found'&&row.count===1));
   assert.ok(metrics.health.some(row=>row.provider==='fixture'&&row.stage==='search'&&row.success_percent===100));
   const renewal=token=>fetch(origin+'/api/renew-http',{method:'POST',signal:AbortSignal.timeout(3000),
     headers:{'Content-Type':'application/json',...(token?{'X-Prisma-Relay-Control':token}:{})},
     body:JSON.stringify({providerId:'renewable',mediaKey:renewableKey,resourceId:'fixture-resource'})});
   assert.equal((await renewal(null)).status,403);
   assert.equal(refreshes,0);
   const released=await renewal(control);
   assert.equal(released.status,200);
   assert.equal((await released.json()).http.resourceId,'fixture-resource');
   assert.equal(refreshes,1);
   console.log('Servidor empaquetado: SQLite, búsqueda progresiva, métricas y renovación protegida verificadas.');
 }finally{server.kill();await closed;catalog.closeAllConnections();await new Promise(resolve=>catalog.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
