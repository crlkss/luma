const net=require('node:net'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process'),{setTimeout:wait}=require('node:timers/promises');

const sha=b=>crypto.createHash('sha1').update(b).digest(),integer=n=>Buffer.from('i'+n+'e');
const str=x=>{const b=Buffer.from(x);return Buffer.concat([Buffer.from(b.length+':'),b]);};
const dict=o=>Buffer.concat([Buffer.from('d'),...Object.keys(o).sort().flatMap(k=>[str(k),o[k]]),Buffer.from('e')]);
const i32=x=>{const b=Buffer.alloc(4);b.writeUInt32BE(x);return b;};
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port)));
// One controlled local BitTorrent seed. It advertises only the generated test media.
exports.withSeed=async function withSeed(input,workspace,run){
 const httpServer=http.createServer();
 const pieceSize=32768,hashes=[];
 for(let offset=0;offset<input.length;offset+=pieceSize)hashes.push(sha(input.subarray(offset,offset+pieceSize)));
 const metainfo=dict({name:str('Donor.mkv'),length:integer(input.length),'piece length':integer(pieceSize),pieces:str(Buffer.concat(hashes))});
 const hash=sha(metainfo);
 const bitfield=Buffer.alloc(Math.ceil(hashes.length/8));
 for(let i=0;i<hashes.length;i++)bitfield[i>>3]|=1<<(7-i%8);
 let bytes=0,peerConnections=0,trHits=0;
 const sockets=new Set();
 const peer=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  let b=Buffer.alloc(0),hello=false,remoteMetadata=0;
  const send=(id,...data)=>{const frame=Buffer.concat([Buffer.from([id]),...data]);socket.write(Buffer.concat([i32(frame.length),frame]));};
  socket.on('data',data=>{
    b=Buffer.concat([b,data]);
    if(!hello&&b.length>=68){
      if(!b.subarray(28,48).equals(hash)){socket.destroy();return;}
      b=b.subarray(68);hello=true;peerConnections++;
      const flags=Buffer.alloc(8);flags[5]=16;
      socket.write(Buffer.concat([Buffer.from([19]),Buffer.from('BitTorrent protocol'),flags,hash,Buffer.from('-PS0500-123456789012')]));
      send(5,bitfield);send(1);send(20,Buffer.from([0]),dict({m:dict({ut_metadata:integer(1)}),metadata_size:integer(metainfo.length)}));
    }
    while(hello&&b.length>=4){
      const n=b.readUInt32BE();
      if(n>1024*1024){socket.destroy();return;}
      if(b.length<n+4)break;
      const msg=b.subarray(4,n+4);b=b.subarray(n+4);
      if(msg[0]===20&&msg[1]===0)remoteMetadata=Number(/11:ut_metadatai(\d+)e/.exec(msg.subarray(2).toString())?.[1])||0;
      if(msg[0]===20&&msg[1]===1&&remoteMetadata){
        const item=Number(/5:piecei(\d+)e/.exec(msg.subarray(2).toString())?.[1]);
        if(Number.isInteger(item))send(20,Buffer.from([remoteMetadata]),dict({msg_type:integer(1),piece:integer(item),total_size:integer(metainfo.length)}),
          metainfo.subarray(item*16384,(item+1)*16384));
      }
      if(msg[0]===6&&msg.length===13){
        const piece=msg.readUInt32BE(1),begin=msg.readUInt32BE(5),len=msg.readUInt32BE(9);
        const data=input.subarray(piece*pieceSize+begin,piece*pieceSize+begin+len);bytes+=data.length;
        send(7,msg.subarray(1,9),data);
      }
    }
  });
 });

 const peerPort=await listen(peer),trackerPort=await listen(httpServer);
 httpServer.on('request',(req,res)=>{
   trHits++;
   res.end(dict({interval:integer(60),peers:str(Buffer.from([127,0,0,1,peerPort>>8,peerPort&255]))}));
 });
 const free=net.createServer(),port=await listen(free);await new Promise(r=>free.close(r));
 const state=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'prisma-p2p-phase5-'));
 const app=path.join(workspace,'desktop/app'),vendor=path.join(workspace,'desktop/vendor');
 const proc=spawn(path.join(vendor,'gostorm.exe'),['--port',String(port),'--state',state],{windowsHide:true,stdio:'ignore',
   env:{...process.env,MULTIVERSO_GOSTORM_CONTROL:'fixture-phase5'}});
 const stopped=new Promise(resolve=>proc.once('close',resolve));
 const base='http://127.0.0.1:'+port;
 try{
   for(let n=0;n<80;n++){
     if((await fetch(base+'/echo',{signal:AbortSignal.timeout(300)}).catch(()=>null))?.ok)break;
     await wait(100);
   }
   const client=require(path.join(app,'tiramisu.cjs')).connect(base,'fixture-phase5');
   const source={kind:'torrent',infoHash:hash.toString('hex'),fileIdx:0,seeders:1,
     trackers:['http://127.0.0.1:'+trackerPort+'/announce']};
   return await run(client,source,()=>({bytes,trHits,peerConnections,pieces:hashes.length}));
 }finally{
   proc.kill();
   for(const socket of sockets)socket.destroy();
   httpServer.closeAllConnections();
   await Promise.all([stopped,new Promise(resolve=>peer.close(resolve)),new Promise(resolve=>httpServer.close(resolve))]);
 }
};
