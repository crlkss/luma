const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

function createOfflineDownloads(directory){
 const manifest=path.join(directory,'index.json');
 fs.mkdirSync(directory,{recursive:true});
 let rows=[];
 try{rows=JSON.parse(fs.readFileSync(manifest,'utf8'));if(!Array.isArray(rows))rows=[];}catch{}
 const active=new Map();const pending=new Map();
 function save(){const tmp=manifest+'.tmp';fs.writeFileSync(tmp,JSON.stringify(rows),'utf8');fs.renameSync(tmp,manifest);}
 function local(id){if(!/^[a-f0-9-]{36}$/i.test(id))throw Error('Descarga inválida');return path.join(directory,id+'.media');}
 function get(id){return rows.find(row=>row.id===id);}
 for(const row of rows){if(['downloading','paused','starting'].includes(row.state)){row.state='error';row.error='La descarga se interrumpió. Vuelve a descargar el episodio.';try{fs.rmSync(local(row.id),{force:true});fs.rmSync(local(row.id)+'.crdownload',{force:true});}catch{}}if(row.state==='ready'&&!fs.existsSync(local(row.id)))row.state='error';}
 save();
 function list(profile){return rows.filter(row=>row.profile===profile).map(row=>({...row}));}
 function update(row,fields){Object.assign(row,fields);save();}
 function start(contents,request){
  const url=new URL(String(request.url||''));
  if(url.protocol!=='https:'||url.username||url.password||/\.(m3u8|mpd)$/i.test(url.pathname)||!['TorBox','Nuve Debrid'].includes(request.provider))throw Error('Se necesita un archivo HTTPS autorizado de TorBox o Nuve Debrid.');
  if(!request.profile||!request.key||!request.media?.title)throw Error('Descarga sin ficha o perfil');
  const current=rows.find(row=>row.profile===request.profile&&row.key===request.key&&['starting','downloading','paused','ready'].includes(row.state));
  if(current)return current;
  if(pending.has(url.href))throw Error('Este archivo ya se está preparando');
  const row={id:randomUUID(),profile:request.profile,key:request.key,media:request.media,provider:request.provider,name:request.name,state:'starting',received:0,total:0,createdAt:Date.now()};
  rows=rows.filter(item=>!(item.key===row.key&&item.profile===row.profile&&item.state==='error'));rows.unshift(row);save();
  const session=contents.session;
  pending.set(url.href,row.id);
  const cleanup=()=>{clearTimeout(timer);session.removeListener('will-download',started);pending.delete(url.href);};
  const timer=setTimeout(()=>{cleanup();if(!get(row.id)){try{fs.rmSync(local(row.id),{force:true});}catch{}return;}update(row,{state:'error',error:'El servidor no inició la transferencia.'});},30000);
  function started(_event,item,owner){
   if(owner!==contents||!item.getURLChain().includes(url.href))return;
   cleanup();
   if(!get(row.id)){item.cancel();return;}
   const type=item.getMimeType().toLowerCase();
   if(/text\/|json|mpegurl|dash\+xml|html/.test(type)||/\.(m3u8|mpd)(?:$|\?)/i.test(item.getURL())){item.cancel();update(row,{state:'error',error:'La fuente no devuelve un archivo de vídeo.'});return;}
   item.setSavePath(local(row.id));active.set(row.id,item);if(row.state==='paused')item.pause();update(row,{state:item.isPaused()?'paused':'downloading',total:item.getTotalBytes()});
   let last=0;
   item.on('updated',(_event,state)=>{row.received=item.getReceivedBytes();row.total=item.getTotalBytes();row.state=item.isPaused()?'paused':state==='interrupted'?'error':'downloading';if(Date.now()-last>1000){save();last=Date.now();}});
   item.once('done',(_event,state)=>{active.delete(row.id);row.received=item.getReceivedBytes();row.total=item.getTotalBytes();if(!get(row.id)){try{fs.rmSync(local(row.id),{force:true});}catch{}return;}update(row,{state:state==='completed'&&row.received>0?'ready':state==='cancelled'?'cancelled':'error',error:state==='interrupted'?'Transferencia interrumpida.':undefined});if(row.state!=='ready')fs.rmSync(local(row.id),{force:true});});
  }
  session.on('will-download',started);
  const headers=Object.fromEntries(Object.entries(request.headers||{}).filter(([key,value])=>/^(accept|accept-language|user-agent|referer|origin)$/i.test(key)&&typeof value==='string'&&!/[\r\n]/.test(value)));
  try{contents.downloadURL(url.href,{headers});}catch(error){cleanup();update(row,{state:'error',error:'No se inició la transferencia.'});throw error;}
  return {...row};
 }
 function action(profile,id,command){
  const row=get(id);if(!row||row.profile!==profile)throw Error('Descarga no disponible');const item=active.get(id);
  if(command==='pause'&&(item||row.state==='starting')){item?.pause();update(row,{state:'paused'});}
  else if(command==='resume'&&row.state==='paused'){if(item&&!item.canResume())throw Error('No se puede reanudar esta transferencia.');item?.resume();update(row,{state:item?'downloading':'starting'});}
  else if(command==='remove'||command==='cancel'){if(item)item.cancel();for(const [url,target] of pending){if(target===id)pending.delete(url);}rows=rows.filter(entry=>entry.id!==id);try{fs.rmSync(local(id),{force:true});}catch{}save();}
  else throw Error('Acción no disponible');
  return list(profile);
 }
 function playback(id){const row=get(id);if(!row||row.state!=='ready'||!fs.existsSync(local(id)))throw Error('El archivo descargado no está disponible');return local(id);}
 return {list,start,action,playback};
}
module.exports={createOfflineDownloads};
