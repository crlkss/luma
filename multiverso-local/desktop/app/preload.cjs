const {contextBridge,ipcRenderer}=require('electron');
let latestPlayerState={};
ipcRenderer.on('player:state',(_,state)=>{if(state&&typeof state==='object')latestPlayerState=state;});
contextBridge.exposeInMainWorld('multiversoDesktop',Object.freeze({
 releaseInfo:()=>ipcRenderer.invoke('luma:release-info'),
 downloadMedia:(request)=>ipcRenderer.invoke("luma:download-media",request),
 downloadList:profile=>ipcRenderer.invoke("luma:download-list",profile),
 downloadAction:request=>ipcRenderer.invoke("luma:download-action",request),
 updateStatus:()=>ipcRenderer.invoke('luma:update-status'),
 checkForUpdate:()=>ipcRenderer.invoke('luma:check-for-update'),
 installUpdate:()=>ipcRenderer.invoke('luma:install-update'),
 onUpdateState:callback=>{
  const listener=(_,state)=>callback(state);
  ipcRenderer.on('luma:update-state',listener);
  return()=>ipcRenderer.removeListener('luma:update-state',listener);
 },
 ...(process.platform==='win32'?{discord:{
   status:()=>ipcRenderer.invoke('luma:discord:status'),
   setEnabled:enabled=>ipcRenderer.invoke('luma:discord:enabled',enabled),
   setSection:section=>ipcRenderer.invoke('luma:discord:section',section),
 }}:{}),
 ...(process.platform==='win32'?{windowAction:action=>ipcRenderer.invoke('window:action',action)}:{}),
 pauseCard:card=>ipcRenderer.invoke("player:pause-card",card),
 episodeShare:generation=>ipcRenderer.invoke('player:episode-share',generation),
 episodePreload:data=>ipcRenderer.invoke('player:episode-preload',data),
 episodePausePreload:()=>ipcRenderer.invoke('player:episode-pause-preload'),
 timelineFrame:(generation,seconds)=>ipcRenderer.invoke('player:timeline-frame',generation,seconds),
 pipDrag:phase=>ipcRenderer.invoke('player:pip-drag',phase),
 windowDrag:phase=>ipcRenderer.invoke('player:window-drag',phase),
 controlsDrag:active=>ipcRenderer.invoke('player:controls-drag',active),
 bounds:rect=>ipcRenderer.invoke('player:bounds',rect),
 startupSources:data=>ipcRenderer.invoke('player:startup-sources',data),
 play:payload=>ipcRenderer.invoke('player:play',payload),stop:keepFullscreen=>ipcRenderer.invoke('player:stop',keepFullscreen),
 alternateAudio:(generation,language,sources,background=false,discoveryPending=false,httpOnly=false)=>ipcRenderer.invoke('player:alternate-audio',{generation,language,sources,background,discoveryPending,httpOnly}),
 audioSourceBatch:(generation,language,sources)=>ipcRenderer.invoke('player:audio-source-batch',{generation,language,sources}),
 cancelAlternateAudio:generation=>ipcRenderer.invoke('player:cancel-alternate-audio',generation),
 alternateSubtitles:data=>ipcRenderer.invoke('player:alternate-subtitles',data),
 subtitleSyncStop:generation=>ipcRenderer.invoke('player:subtitle-sync-stop',generation),
 subtitleSyncEnabled:enabled=>ipcRenderer.invoke('player:subtitle-sync-enabled',enabled),
 subtitleSync:(generation,automatic)=>ipcRenderer.invoke('player:subtitle-sync',{generation,automatic}),
 subtitlePin:(generation,pinned=true)=>ipcRenderer.invoke('player:subtitle-pin',generation,pinned),
 subtitleVariants:(generation,items)=>ipcRenderer.invoke('player:subtitle-variants',{generation,items}),
 command:(name,value,generation)=>ipcRenderer.invoke('player:command',name,value,generation),subtitle:(text,title,language,generation,select=true,metadata)=>ipcRenderer.invoke('player:subtitle',{...metadata,text,title,language,generation,select}),
 onPointerMove:callback=>{const listener=()=>callback();ipcRenderer.on('player:pointer-move',listener);return()=>ipcRenderer.removeListener('player:pointer-move',listener);},
 initialState:()=>latestPlayerState,
 onPipAction:callback=>{const listener=(_,action)=>callback(action);ipcRenderer.on('player:pip-action',listener);return()=>ipcRenderer.removeListener('player:pip-action',listener);},
 state:()=>ipcRenderer.invoke('player:state'),onState:callback=>{const listener=(_,state)=>callback(state);ipcRenderer.on('player:state',listener);return()=>ipcRenderer.removeListener('player:state',listener);}
}));
