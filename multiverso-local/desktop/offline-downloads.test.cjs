const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const {EventEmitter}=require('node:events');const {createOfflineDownloads}=require('./app/offline-downloads.cjs');
test('device downloads persist with pause, completion, profile separation and local playback',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'luma-offline-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const service=createOfflineDownloads(root),session=new EventEmitter(),contents={session,downloadURL(){}};
 const row=service.start(contents,{profile:'p1',key:'tv:1:1:1',media:{title:'Fixture'},name:'Fixture.mp4',provider:'Nuve Debrid',url:'https://example.test/fixture.mp4',headers:{}});
 assert.equal(service.list('p2').length,0);assert.throws(()=>service.playback(row.id));
 const item=new EventEmitter();let paused=false;Object.assign(item,{getURLChain:()=>['https://example.test/fixture.mp4'],getURL:()=> 'https://example.test/fixture.mp4',getMimeType:()=> 'video/mp4',getTotalBytes:()=>4,getReceivedBytes:()=>4,isPaused:()=>paused,canResume:()=>true,pause:()=>{paused=true;},resume:()=>{paused=false;},setSavePath:file=>fs.writeFileSync(file,'test')});
 session.emit('will-download',{},item,contents);service.action('p1',row.id,'pause');assert.equal(service.list('p1')[0].state,'paused');service.action('p1',row.id,'resume');item.emit('done',{},'completed');
 const reopen=createOfflineDownloads(root);assert.equal(reopen.list('p1')[0].state,'ready');assert.equal(fs.readFileSync(reopen.playback(row.id),'utf8'),'test');assert.throws(()=>reopen.action('p2',row.id,'remove'));reopen.action('p1',row.id,'remove');assert.equal(reopen.list('p1').length,0);
});
