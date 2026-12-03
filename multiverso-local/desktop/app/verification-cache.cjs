const {DatabaseSync}=require('node:sqlite');
const {mkdirSync}=require('node:fs');
const {dirname}=require('node:path');
const {createHash}=require('node:crypto');

exports.open=function open(file,now=Date.now){
 mkdirSync(dirname(file),{recursive:true});
 const db=new DatabaseSync(file);
 db.exec('CREATE TABLE IF NOT EXISTS streamsync_verification (key TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL)');
 const find=db.prepare('SELECT data FROM streamsync_verification WHERE key=? AND expires>?');
 const expire=db.prepare('DELETE FROM streamsync_verification WHERE expires<=?');
 const write=db.prepare('INSERT OR REPLACE INTO streamsync_verification VALUES(?,?,?)');
 let lastPrune=-Infinity;
 function get(key){
   try{
     const row=find.get(key,now());
     return row&&JSON.parse(row.data);
   }catch{return undefined;}
 }
 function put(key,value,ttl){
   try{
     const time=now();
     if(time-lastPrune>=60000){
       expire.run(time);
       db.exec('DELETE FROM streamsync_verification WHERE key IN (SELECT key FROM streamsync_verification ORDER BY expires DESC LIMIT -1 OFFSET 2048)');
       lastPrune=time;
     }
     write.run(key,JSON.stringify(value),time+ttl);
   }catch{}
 }
 return {get,put,close:()=>db.close()};
};

exports.key=function key(source,position){
 const identity=source.kind==='torrent'?[source.infoHash,source.fileIdx,source.filename]:[require("./http-source.cjs").identity(source)];
 return createHash('sha256').update(JSON.stringify([source.kind,identity,position.mediaId,position.season,position.episode])).digest('hex');
};
