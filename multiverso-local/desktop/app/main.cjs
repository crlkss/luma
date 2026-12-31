const {app,BrowserWindow,ipcMain,dialog,shell,screen,globalShortcut}=require('electron');

const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process'),crypto=require('node:crypto');

app.setName('Luma');
app.commandLine.appendSwitch('disk-cache-size',String(128*1024**2));

const ROOT=app.isPackaged?process.resourcesPath:path.resolve(__dirname,'..');

const DATA=path.join(app.getPath('appData'),'Multiverso');app.setPath('userData',DATA);fs.mkdirSync(DATA,{recursive:true});
const updates=require('./luma-updates.cjs');
let releaseInfo={version:app.getVersion(),updatedAt:null};
const unavailableUpdate=()=>({status:'unavailable'});
let updater={status:unavailableUpdate,check:unavailableUpdate,install:unavailableUpdate};
const discordPresence=require('./luma/discord.cjs').createDiscordPresence({dataDir:DATA});
let discordMedia;

const relayControl=crypto.randomBytes(32).toString("hex");
const appLifetime=new AbortController(),services=require('./service-lifecycle.cjs');
const ORIGIN='http://127.0.0.1:3002';let win,pipWindow,mpv,socket,shutdown=false,playGeneration=0,currentState={},pipRestore=null,mainVideoBounds=null,pipSkipShortcut=false,pipShortcutReleaseTimer=null;const children=new Set();
let pipWindowChrome;
function getPipWindowChrome(){
 if(process.platform!=='win32')return null;
 return pipWindowChrome??=require('./pip-window-chrome.cjs');
}

const sleep=ms=>new Promise(r=>setTimeout(r,ms));

let surface;
function videoSurface(){return surface ??= require('./video-surface.cjs');}
let controlsWindow=null,controlsBounds=null,controlsTimer=null,controlsIgnoring=true,controlsDragging=false;
let pipDrag=null;
let playbackWindowDrag=null;

function pipVideoRect(visible){
 if(!pipWindow||pipWindow.isDestroyed())return null;
 const {width,height}=pipWindow.getContentBounds();
 return {x:0,y:0,width,height,visible,covers:[]};
}

function syncPipVideo(){
 if(!pipRestore||!pipWindow||pipWindow.isDestroyed()||!surface)return;
 const visible=['playing','ended'].includes(currentState.phase)&&mainVideoBounds?.visible===true;
 try{videoSurface().bounds(pipWindow,pipVideoRect(visible));}catch{}
}

function releasePipShortcut(){
 if(pipShortcutReleaseTimer)clearTimeout(pipShortcutReleaseTimer);
 pipShortcutReleaseTimer=setTimeout(()=>{
  pipShortcutReleaseTimer=null;
  const pipFocused=!!(pipWindow&&!pipWindow.isDestroyed()&&pipWindow.isFocused());
  const overlayFocused=!!(controlsWindow&&!controlsWindow.isDestroyed()&&controlsWindow.isFocused());
  if(!pipFocused&&!overlayFocused&&pipSkipShortcut){globalShortcut.unregister('F8');pipSkipShortcut=false;}
 },120);
}

function registerPipShortcut(){
 if(!pipRestore||pipSkipShortcut)return;
 pipSkipShortcut=globalShortcut.register('F8',()=>{
  if(pipRestore&&pipWindow&&!pipWindow.isDestroyed()&&win&&!win.isDestroyed())
   win.webContents.send('player:pip-action','skip-intro');
 });
 logStreamSync('player-pip-shortcut',{registered:pipSkipShortcut});
}

function restorePictureInPicture(){
 if(!pipRestore||!win||win.isDestroyed())return false;
 if(pipShortcutReleaseTimer){clearTimeout(pipShortcutReleaseTimer);pipShortcutReleaseTimer=null;}
 if(pipSkipShortcut){globalShortcut.unregister('F8');pipSkipShortcut=false;}
 const detached=pipWindow;
 pipDrag=null;
 pipRestore=null;
 if(controlsWindow&&!controlsWindow.isDestroyed()){
  reparentControls(win,false);
 }
 if(surface&&mainVideoBounds){
  try{videoSurface().reparent(win,mainVideoBounds);}catch{}
 }
 pipWindow=null;
 if(detached&&!detached.isDestroyed())detached.destroy();
 if(mainVideoBounds){
  controlsBounds={x:mainVideoBounds.x,y:mainVideoBounds.y,width:mainVideoBounds.width,height:mainVideoBounds.height,
   videoInput:mainVideoBounds.visible===true,targets:controlsBounds?.targets||[]};
 }
 win.show();
 win.focus();
 publish({pip:false,fullscreen:win.isFullScreen()});
 syncControlsWindow();
 logStreamSync('player-pip',{active:false});
 return true;
}

function togglePictureInPicture(){
 if(pipRestore){restorePictureInPicture();return false;}
 if(!win||win.isDestroyed())return false;
 const work=screen.getDisplayMatching(win.getBounds()).workArea;
 const width=Math.min(480,work.width),height=Math.min(270,work.height);
 const x=Math.max(work.x,work.x+work.width-width-20),y=Math.max(work.y,work.y+work.height-height-20);
 const detached=new BrowserWindow({x,y,width,height,minWidth:320,minHeight:180,frame:false,transparent:false,
  backgroundColor:'#000000',title:'',resizable:true,movable:true,alwaysOnTop:true,skipTaskbar:true,
  autoHideMenuBar:true,fullscreenable:false,hasShadow:false,
  webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
 pipWindow=detached;
 pipRestore={detached:true};
 detached.setIgnoreMouseEvents(false);
 detached.on('resize',()=>{syncPipVideo();syncControlsWindow();});
 detached.on('move',syncControlsWindow);
 detached.on('will-move',(_,nextBounds)=>syncControlsWindow(nextBounds));
 detached.on('will-resize',(_,nextBounds)=>syncControlsWindow(nextBounds));
 detached.on('focus',registerPipShortcut);
 detached.on('blur',releasePipShortcut);
 detached.on('close',event=>{
  if(pipRestore&&pipWindow===detached){event.preventDefault();restorePictureInPicture();}
 });
 detached.once('closed',()=>{if(pipWindow===detached)pipWindow=null;});
 const chrome=getPipWindowChrome();
 if(chrome){
  try{logStreamSync('player-pip-chrome',{phase:'enter',ok:true,corners:chrome.round(detached)});}
  catch{logStreamSync('player-pip-chrome',{phase:'enter',ok:false});}
 }
 try{
  if(surface)videoSurface().reparent(detached,pipVideoRect(['playing','ended'].includes(currentState.phase)&&mainVideoBounds?.visible===true));
  reparentControls(detached,true);
 }catch(error){
  if(surface&&mainVideoBounds){try{videoSurface().reparent(win,mainVideoBounds);}catch{}}
  pipRestore=null;
  pipWindow=null;
  if(!detached.isDestroyed())detached.destroy();
  throw error;
 }
 // Paint the PiP host even while mpv is between episodes.
 void detached.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(
   '<!doctype html><html lang="es"><meta charset="utf-8"><style>html{background:#000}</style></html>'
 )).catch(()=>{});
 detached.show();
 chrome?.uncloak(detached);
 detached.focus();
 publish({pip:true,fullscreen:false});
 syncControlsWindow();
 logStreamSync('player-pip',{active:true,width,height});
 return true;
}

function toggleWindowFullscreen(){
 if(pipRestore){restorePictureInPicture();return false;}
 if(!win||win.isDestroyed())return false;
 const requested=!win.isFullScreen();
 logStreamSync('window-fullscreen-request',{requested});
 win.setFullScreenable(true);
 if(requested&&win.isMinimized())win.restore();
 win.setFullScreen(requested);
 win.focus();
 setTimeout(()=>{
   if(!win||win.isDestroyed())return;
   const active=win.isFullScreen();
   publish({fullscreen:active,pip:!!pipRestore});
   logStreamSync('window-fullscreen-confirmed',{requested,active});
 },180);
 return requested;
}

function reparentControls(host,detached){
 if(!controlsWindow||controlsWindow.isDestroyed())return;
 try{
   controlsWindow.setParentWindow(host);
   controlsWindow.setAlwaysOnTop(detached,'floating');
   if(detached){
     controlsWindow.setIgnoreMouseEvents(false);
     controlsIgnoring=false;
     controlsWindow.moveTop();
     getPipWindowChrome()?.uncloak(controlsWindow);
   }
 }catch{}
}

function syncControlsWindow(anticipatedBounds){
 if(!controlsWindow||controlsWindow.isDestroyed()||!controlsBounds||!win||win.isDestroyed())return;
 const {x,y,width,height,targets,videoInput}=controlsBounds;
 const detached=!!(pipRestore&&pipWindow&&!pipWindow.isDestroyed());
 const host=detached?pipWindow:win;
 if(controlsWindow.getParentWindow()!==host)reparentControls(host,detached);
 const zoom=host.webContents.getZoomFactor();
 const contentBounds=host.getContentBounds();
 const hostBounds=host.getBounds();
 const hasAnticipatedBounds=anticipatedBounds&&['x','y','width','height'].every(key=>Number.isFinite(anticipatedBounds[key]));
 const parent=hasAnticipatedBounds?{
  x:contentBounds.x+anticipatedBounds.x-hostBounds.x,
  y:contentBounds.y+anticipatedBounds.y-hostBounds.y,
  width:Math.max(1,contentBounds.width+anticipatedBounds.width-hostBounds.width),
  height:Math.max(1,contentBounds.height+anticipatedBounds.height-hostBounds.height),
 }:contentBounds;
 const rect=detached?{x:parent.x,y:parent.y,width:parent.width,height:parent.height}:
   {x:Math.round(parent.x+x*zoom),y:Math.round(parent.y+y*zoom),
    width:Math.max(1,Math.round(width*zoom)),height:Math.max(1,Math.round(height*zoom))};
 const current=controlsWindow.getBounds();
 if(Object.keys(rect).some(key=>rect[key]!==current[key]))controlsWindow.setBounds(rect,false);
 if(host.isMinimized()||!host.isVisible()){
   if(controlsWindow.isVisible())controlsWindow.hide();
   return;
 }
 if(!controlsWindow.isVisible()){
   controlsWindow.showInactive();
   if(detached)getPipWindowChrome()?.uncloak(controlsWindow);
 }
 const cursor=screen.getCursorScreenPoint();
 const pointerX=(cursor.x-rect.x)/zoom,pointerY=(cursor.y-rect.y)/zoom;
 const activeWidth=detached?rect.width/zoom:width,activeHeight=detached?rect.height/zoom:height;
 const overVideo=videoInput&&pointerX>=0&&pointerY>=0&&pointerX<activeWidth&&pointerY<activeHeight;
 const interactive=detached||controlsDragging||overVideo||targets.some(hit=>pointerX>=hit.x&&pointerY>=hit.y&&
   pointerX<hit.x+hit.width&&pointerY<hit.y+hit.height);
 if(controlsIgnoring===interactive){
   controlsIgnoring=!interactive;
   controlsWindow.setIgnoreMouseEvents(controlsIgnoring);
 }
}
let enginePort=0,engineOrigin='',statsTimer=null,cursorTimer=null,pauseFade=null;
async function freePort(){return new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});});}
const STARTUP_TIMEOUT=require('ms')('45s');

const expectedExits=new WeakSet();
function child(exe,args,options={}){
 appLifetime.signal.throwIfAborted();
 const started=performance.now(), processId=crypto.randomUUID(), process=path.basename(exe);
 const generation=playGeneration;
 const p=spawn(exe,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],...options});
 children.add(p);
 logStreamSync('process-start',{process,processId,pid:p.pid,generation});
 const diagnostics=new Map();
 const patterns=[['next-missing',/Cannot find module ['"]next['"]/],['file-locked',/EBUSY/],
   ['java-reported',/javaw?\.exe|java\.lang\./i],['port-in-use',/EADDRINUSE/],
   ['partial-transfer',/Transferred a partial file/i],['invalid-nal',/Invalid NAL unit size/i],
   ['missing-picture-reference',/Could not find ref with POC/i]];
 const inspectLine=line=>{
   for(const [reason,pattern] of patterns){
     if(!pattern.test(line))continue;
     const count=(diagnostics.get(reason)||0)+1;
     diagnostics.set(reason,count);
     if(count===1)logStreamSync('process-diagnostic',{process,processId,generation,reason});
   }
 };
 const consume=stream=>{
   let remainder='';
   stream?.on('data',chunk=>{
     const lines=(remainder+String(chunk)).split(/[\r\n]+/);
     remainder=lines.pop().slice(-2048);
     for(const line of lines)inspectLine(line);
   });
   stream?.once('end',()=>inspectLine(remainder));
 };
 consume(p.stdout);
 consume(p.stderr);
 p.once('error',error=>logStreamSync('process-error',{process,processId,generation,reason:error.code}));
 p.once('close',(code,signal)=>{
   children.delete(p);
   for(const [reason,count] of diagnostics)if(count>1)logStreamSync('process-diagnostic-summary',{process,processId,generation,reason,count});
   logStreamSync('process-end',{process,processId,generation,code,reason:signal,ms:Math.round(performance.now()-started),
     expected:shutdown||expectedExits.has(p)||code===0});
 });
 return p;
}

function publish(data){
 if(data.tracks)data={...data,tracks:data.tracks.map(track=>track.type==='sub'&&track['main-selection']===1?
   {...track,selected:false}:track)};
 const oldBuffer=currentState.cachedSeconds;
 currentState={...currentState,...data};
 if(discordMedia&&(data.phase!==undefined||data.paused!==undefined||data.buffering!==undefined))
   discordPresence.setPlayback({...discordMedia,phase:currentState.phase,paused:!!currentState.paused,buffering:!!currentState.buffering});
 if(data.phase&&pipRestore)syncPipVideo();
 updateSubtitleAudioBuffer();
 if(data.tracks||data.phase==="playing")updateSubtitleGuide();
 if(data.buffering||data.seeking||data.paused){
   if(alternateAudioJob&&(alternateAudioJob.background||data.buffering||data.seeking)&&!alternateAudioJob.applying)alternateAudioJob.abort();
   if(currentState.engine==="http")nextEpisodeJob?.abort();
 }
 if(data.tracks&&subtitleDelayTracks!=null&&selectedSubtitleId(data.tracks)!==subtitleDelayTracks){
   const resetDelay=subtitleDelayOwner==='automatic';
   subtitleDelayOwner=undefined;
   subtitleDelayTracks=undefined;
   const generation=playGeneration;
   subtitleReset=subtitleReset.then(async()=>{
     if(generation!==playGeneration)return;
     await confirmedCommand(['set_property','sub-speed',1]);
     if(resetDelay&&generation===playGeneration)await confirmedCommand(['set_property','sub-delay',0]);
   }).catch(()=>{});
 }
 if(goStormPlayback&&goStormPlayback.generation===currentState.generation){
   const newBuffer=data.cachedSeconds;
   if(Number.isFinite(newBuffer)&&Number.isFinite(oldBuffer)&&newBuffer<oldBuffer-.12){
     goStormPlayback.preloadAfter=Date.now()+1800;
     episodeCache?.pauseNext();
   }
   if(data.buffering||data.seeking){
     nextEpisodeJob?.abort();
     goStormPlayback.preloadAfter=Date.now()+1800;
     episodeCache?.pauseNext();
   }
 }
 if(win&&!win.isDestroyed())win.webContents.send('player:state',currentState);

}

let startupJob, startupSources, verificationCache, httpMedia, databaseDirectory=path.join(DATA,"data");
let playbackUrl,subtitleSyncJob,subtitleDelayOwner,subtitleDelayTracks,pendingSubtitleCorrection;
let subtitleAudioBuffer,subtitleAudioKey,subtitleCaptureStarted=0;
let autoSubtitleCapture=false,subtitleAlignmentHistory,subtitleDialogue;
let subtitleGuideId;
function updateSubtitleGuide(){
 if(!socket||socket.destroyed||currentState.phase!=='playing')return;
 const tracks=currentState.tracks||[];
 const primary=tracks.find(track=>track.type==='sub'&&track.selected);
 const guide=primary?.external?subtitleReference(tracks,primary).referenceSubtitleIndex:undefined;
 const id=Number.isInteger(guide)?tracks.find(track=>track.type==='sub'&&!track.external&&track['ff-index']===guide)?.id:undefined;
 if(id===subtitleGuideId)return;
 subtitleGuideId=id;
 command(['set_property','secondary-sid',id??'no']);
}
let thumbnailRequest,thumbnailGeneration;
const timelineFrames=new Map();
function clearSubtitleAudioBuffer(){
 subtitleAudioBuffer?.stop();
 subtitleAudioBuffer=subtitleAudioKey=undefined;
}
function updateSubtitleAudioBuffer(){
 const {phase,paused,buffering,seeking,muted,volume,speed,subtitleSeekRevision,audioDelay,tracks}=currentState;
 if((!autoSubtitleCapture&&!subtitleSyncJob)||!mpv?.pid||phase!=='playing'||paused||buffering||seeking||muted||!volume||Math.abs((speed||1)-1)>.001){
   if(subtitleAudioBuffer)clearSubtitleAudioBuffer();
   return;
 }
 const audio=tracks?.find(track=>track.type==='audio'&&track.selected);
 if(!audio||!tracks.some(track=>track.type==='sub'&&track.selected&&
   (textSubtitle.test(track.codec||'')||subtitleFiles.has(subtitlePathKey(track['external-filename']))))){
   if(subtitleAudioBuffer)clearSubtitleAudioBuffer();
   return;
 }
 const key=`${mpv.pid}:${audio.id}:${audioDelay||0}:${subtitleSeekRevision||0}`;
 if(key===subtitleAudioKey&&(!subtitleAudioBuffer?.closed||performance.now()-subtitleCaptureStarted<1000))return;
 clearSubtitleAudioBuffer();
 const {playbackBuffer}=require('./playback-loopback.cjs');
 subtitleAudioKey=key;
 subtitleCaptureStarted=performance.now();
 subtitleAudioBuffer=playbackBuffer(path.join(ROOT,'vendor','playback-loopback.exe'),mpv.pid);
}
let alternateAudioContext,alternateAudioJob,alternateSubtitleJob;
const recentAudioDonors=new Map();
const audioResume=require('./audio-resume.cjs').open(DATA);
const syncLog=require('./streamsync.cjs').openLog(DATA);
const operations=new Map();
function logStreamSync(event,details={}){
 const operation=operations.get(details.generation);
 syncLog.record(event,{operationId:operation?.id,...details});
}
const preparedAudio=new Map();
const audioPreparationKey=(id,season,episode,language)=>[id,season,episode,language].join(':');
const alternateAudioTracks=new Map();
const selectedSubtitleId=(tracks=[])=>tracks.find(track=>track.type==='sub'&&track.selected)?.id;
const subtitlePathKey=file=>typeof file==='string'?path.normalize(file).toLowerCase():undefined;
const audioPathKey=(file,index)=>typeof file==='string'?JSON.stringify([file,index]):undefined;
const subtitleFiles=new Map(),subtitleVariants=new Map();
let subtitlePinned=false,subtitleReset=Promise.resolve();
const alignedSubtitleFiles=new Set();

function stopMpv(){subtitleDialogue=undefined;subtitleGuideId=undefined;pendingSubtitleCorrection=undefined;thumbnailRequest?.abort();timelineFrames.clear();clearSubtitleAudioBuffer();startupJob?.abort();startupJob=undefined;startupSources=undefined;alternateAudioContext?.donorLifetime?.abort();alternateSubtitleJob?.abort();alternateSubtitleJob=undefined;alternateAudioJob?.abort();alternateAudioJob=undefined;alternateAudioContext=undefined;alternateAudioTracks.clear();alignedSubtitleFiles.clear();subtitleVariants.clear();subtitlePinned=false;subtitleReset=Promise.resolve();subtitleSyncJob?.abort();subtitleSyncJob=undefined;subtitleDelayOwner=undefined;subtitleDelayTracks=undefined;playbackUrl=undefined;subtitleFiles.clear();stopEpisodeWork();clearInterval(pauseFade);pauseFade=null;clearInterval(cursorTimer);cursorTimer=null;for(const p of pendingCommands.values()){clearTimeout(p.timer);p.reject(new Error('Reproducción cerrada'));}pendingCommands.clear();clearInterval(statsTimer);statsTimer=null;surface?.close();if(socket){socket.destroy();socket=null;}if(mpv){expectedExits.add(mpv);mpv.kill();mpv=null;}}

async function json(url,body,timeout=20000,signal){
 let r;
 try{r=await fetch(url,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout)});}
 catch(error){signal?.throwIfAborted();const code=error.cause?.code||error.name;fs.appendFileSync(path.join(DATA,'engine-connection.log'),`${new Date().toISOString()} ${new URL(url).pathname} ${code}\n`);throw new Error(code==='TimeoutError'?'El motor tardó demasiado en responder.':'El motor de reproducción perdió la conexión o se cerró. Se reiniciará al intentar otra fuente.');}
 if(!r.ok){void r.body?.cancel().catch(()=>{});fs.appendFileSync(path.join(DATA,'engine-connection.log'),`${new Date().toISOString()} HTTP ${r.status}\n`);throw new Error(`El motor respondió HTTP ${r.status}`);}const d=await r.json();if(d.error)throw new Error(String(d.error));return d;
}
let engineStarting=null,engineProcess=null;
const cachePolicy=require('./cache-policy.cjs');
let engineTrim;
function trimLegacyEngineCache(){
 if(engineStarting||engineProcess)return;
 engineTrim??=cachePolicy.trimEngine(DATA,{signal:appLifetime.signal}).then(result=>{
   logStreamSync('engine-cache-trim',{bytes:result.freedBytes,count:result.removed});
 }).catch(()=>{});
 return engineTrim;
}
async function ensureEngine(){
 if(engineStarting)return engineStarting;
 const cleaning=trimLegacyEngineCache();
 engineStarting=(async()=>{
  if(engineProcess&&engineProcess.exitCode===null&&!engineProcess.killed){await waitFor(engineOrigin+'/heartbeat',engineProcess,15000);return;}
  await cleaning;
  appLifetime.signal.throwIfAborted();
  enginePort=await freePort();engineOrigin=`http://127.0.0.1:${enginePort}`;
  const serviceHome=path.join(DATA,'engine');fs.mkdirSync(serviceHome,{recursive:true});
  const applied=await cachePolicy.engineSettings(serviceHome).catch(()=>false);
  const process=child(path.join(ROOT,'vendor','stream-server.exe'),['--no-tray'],{env:{...global.process.env,MULTIVERSO_ENGINE_HOME:serviceHome,MULTIVERSO_ENGINE_PORT:String(enginePort),PATH:path.join(ROOT,'vendor','ffmpeg')+';'+global.process.env.PATH}});
  engineProcess=process;
  process.once('exit',()=>{if(engineProcess===process)engineProcess=null;});
  await waitFor(engineOrigin+'/heartbeat',process,15000);
  if(!applied)await json(engineOrigin+'/settings',{cacheSize:cachePolicy.ENGINE_BUDGET},2300,appLifetime.signal).catch(()=>{});
 })();
 try{await engineStarting;}finally{engineStarting=null;}
}

let goStormProcess=null,goStormStarting=null,goStormClient=null;
let goStormPlayback=null,goStormPlaybackAbort=null,nextEpisodeJob=null,warmTorrent=null;
const {observePlayback,transferMargin,watchBufferStalls,qualityKey,warmPlayback}=require('./startup-buffer.cjs');
const warmedHttp=warmPlayback();
let episodeCachePromise,episodeCache,cacheSettings={};
function getEpisodeCache(){
 episodeCachePromise??=require('./episode-cache.cjs').open(
   typeof cacheSettings.directory==='string'&&path.isAbsolute(cacheSettings.directory)?cacheSettings.directory:path.join(DATA,'episode-cache'),
   {budgetGB:cacheSettings.budgetGB,reserveGB:cacheSettings.reserveGB}).then(cache=>{
   episodeCache=cache;
   return cache;
 }).catch(error=>{
   console.warn('Caché de episodios:',error.message);
   return null;
 });
 return episodeCachePromise;
}

function scheduleEpisodeCacheTrim(){
 const timer=setTimeout(async()=>{
   if(shutdown)return;
   if(goStormPlayback||['resolving','loading','playing'].includes(currentState.phase)){
     scheduleEpisodeCacheTrim();
     return;
   }
   try{
     const cache=await getEpisodeCache();
     if(shutdown)return;
     if(goStormPlayback||['resolving','loading','playing'].includes(currentState.phase)){
       scheduleEpisodeCacheTrim();
       return;
     }
     await cache?.trim?.();
   }catch{}
 },12000);
 timer.unref?.();
}

function canPreload(generation,background=false,minBuffer=35){
 if(playGeneration!==generation||currentState.phase!=='playing'||currentState.buffering||currentState.seeking)return false;
 if(!background)return true;
 const buffer=currentState.cachedSeconds;
 const remaining=currentState.duration-currentState.time;
 const target=Math.min(minBuffer,Math.max(minBuffer===35?6:2,Number.isFinite(remaining)?remaining*.5:minBuffer));
 return Date.now()>=(goStormPlayback?.preloadAfter||0)&&Number.isFinite(buffer)&&buffer>=target;
}

function cacheMedia(payload,episode){
 if(!Number.isSafeInteger(payload.mediaId)||payload.mediaId<=0)return null;
 if(!episode)return {type:'movie',id:payload.mediaId};
 const validPoint=point=>Number.isSafeInteger(point?.season)&&point.season>=0&&
   Number.isSafeInteger(point?.episode)&&point.episode>0;
 if(!validPoint(payload))return null;
 return {type:'tv',id:payload.mediaId,season:payload.season,episode:payload.episode,
   previous:validPoint(payload.previous)?payload.previous:undefined,
   next:validPoint(payload.next)?payload.next:undefined};
}

async function ensureGoStorm(){
 if(goStormClient&&goStormProcess?.exitCode===null&&goStormProcess.signalCode===null)return goStormClient;
 if(goStormStarting)return goStormStarting;
 goStormStarting=(async()=>{
   const port=await freePort();
   appLifetime.signal.throwIfAborted();
   const started=performance.now();
   const secret=crypto.randomBytes(24).toString('hex');
   const exe=path.join(ROOT,'vendor','gostorm.exe');
   const service=child(exe,['--port',String(port),'--state',path.join(DATA,'gostorm')],{
     env:{...global.process.env,MULTIVERSO_GOSTORM_CONTROL:secret},
   });
   goStormProcess=service;
   const base=`http://127.0.0.1:${port}`;
   try{
     await waitFor(base+'/echo',service,6500,'GET');
   }catch(error){
     service.kill();
     throw error;
   }
   appLifetime.signal.throwIfAborted();
   goStormClient=require('./tiramisu.cjs').connect(base,secret);
   void getEpisodeCache();
   logStreamSync('gostorm-ready',{ms:Math.round(performance.now()-started),reason:'playback-demand'});
   return goStormClient;
 })();
 try{return await goStormStarting;}finally{goStormStarting=null;}
}

function stopEpisodeWork(){
 const playing=goStormPlayback;
 if(playing?.episode)void playing.client.share(playing.hash,false).catch(()=>{});
 goStormPlaybackAbort?.abort();
 goStormPlaybackAbort=null;
 goStormPlayback=null;
 nextEpisodeJob?.abort();
 nextEpisodeJob=null;
 if(warmTorrent)warmTorrent.expires=Math.min(warmTorrent.expires,Date.now()+3*60*1000);
}

function rememberWarmTorrent(result,source,position,client){
 if(warmTorrent)clearInterval(warmTorrent.timer);
 const warm={hash:result.hash,key:require("./verification-cache.cjs").key(source,position),result:{...result,client},expires:Date.now()+12*60*1000,timer:null};
 warm.timer=setInterval(()=>{
   if(Date.now()>=warm.expires||shutdown){
     clearInterval(warm.timer);
     if(warmTorrent===warm)warmTorrent=null;
     return;
   }
   void result.keep().catch(()=>{});
 },7500);
 warm.timer.unref();
 warmTorrent=warm;
}

function waitFor(url,process,timeout=STARTUP_TIMEOUT,method='HEAD',headers,status,pollMs){
 return services.ready(url,process,{timeout,method,headers,status,pollMs,signal:appLifetime.signal});
}

function trusted(event){if(event.sender!==win?.webContents||new URL(event.senderFrame.url).origin!==ORIGIN)throw new Error('Origen no permitido');}
ipcMain.handle('luma:release-info',event=>{trusted(event);return releaseInfo;});
const pendingMediaDownloads=new Set();
const mediaDownloadPaths=new Set();
function downloadMediaFile(contents,url,requestedName){
 if(pendingMediaDownloads.has(url))throw Error("Ya se está preparando esta descarga.");
 const folder=path.join(app.getPath('downloads'),'Luma');
 fs.mkdirSync(folder,{recursive:true});
 return new Promise((resolve,reject)=>{
  const session=contents.session;
  const cleanup=()=>{clearTimeout(timeout);session.removeListener('will-download',started);pendingMediaDownloads.delete(url);};
  const timeout=setTimeout(()=>{cleanup();reject(Error('No se pudo iniciar la descarga.'));},30000);
  function started(_event,item,source){
   if(source!==contents||!item.getURLChain().includes(url))return;
   cleanup();
   const proposed=String(requestedName||item.getFilename()||'Luma.video').replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/^[. ]+|[. ]+$/g,'').slice(0,150)||'Luma.video';
   const actualExtension=path.extname(item.getFilename());
   const filename=proposed.endsWith('.video')&&/^\.(mkv|mp4|avi|webm|mov|m4v)$/i.test(actualExtension)?proposed.slice(0,-6)+actualExtension:proposed;
   const extension=path.extname(filename),stem=filename.slice(0,filename.length-extension.length);
   let destination=path.join(folder,filename),suffix=2;
   while(fs.existsSync(destination)||mediaDownloadPaths.has(destination))destination=path.join(folder,`${stem} (${suffix++})${extension}`);
   mediaDownloadPaths.add(destination);
   item.setSavePath(destination);
   item.once('done',()=>mediaDownloadPaths.delete(destination));
   resolve({kind:'download'});
  }
  pendingMediaDownloads.add(url);session.on('will-download',started);
  try{contents.downloadURL(url);}catch(error){cleanup();reject(error);}
 });
}
ipcMain.handle("luma:download-media",async(event,request)=>{
 trusted(event);
 const url=new URL(String(request?.url||""));
 if(url.protocol==="magnet:"&&/^magnet:\?xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.test(url.href)){
   await shell.openExternal(url.href);return {kind:"external"};
 }
 if(url.protocol!=="https:"||url.username||url.password||/nuve|primerlatino/i.test(url.hostname)||/\.(m3u8|mpd)$/i.test(url.pathname))throw new Error("Solo se admiten archivos HTTPS o enlaces magnet.");
 if(!/torbox/i.test(String(request?.provider||""))||/nuve|primer\s*latino/i.test(String(request?.provider||"")))throw new Error("La descarga HTTPS debe proceder de TorBox.");
 return downloadMediaFile(win.webContents,url.href,request?.name);
});
ipcMain.handle('luma:update-status',event=>{trusted(event);return updater.status();});
ipcMain.handle('luma:check-for-update',event=>{trusted(event);return updater.check();});
ipcMain.handle('luma:install-update',event=>{trusted(event);return updater.install();});

function http(value){const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw new Error('Enlace de vídeo no permitido');return u.href;}

let commandId=0;const pendingCommands=new Map();
function confirmedCommand(args,async=false){return new Promise((resolve,reject)=>{if(!socket||socket.destroyed){reject(new Error('El reproductor no está conectado'));return;}const id=++commandId;const timer=setTimeout(()=>{pendingCommands.delete(id);reject(new Error('mpv no confirmó el cambio'));},10000);pendingCommands.set(id,{resolve,reject,timer});socket.write(JSON.stringify({command:args,request_id:id,...(async?{async:true}:{})})+'\n');});}
function command(args){if(!socket||socket.destroyed)throw new Error('El reproductor todavía no está listo');socket.write(JSON.stringify({command:args})+'\n');}

function matchingTorrentSubtitles(files,index,base){
 const selected=files[index];
 if(!selected)return [];
 const stem=path.basename(selected.name||selected.path||'').replace(/\.[^.]+$/,'').toLowerCase();
 if(!stem)return [];
 return files.flatMap((file,i)=>{
   const name=path.basename(file.name||file.path||'').toLowerCase();
   return /\.(srt|ass|ssa|vtt)$/.test(name)&&name.startsWith(stem) ? [`${base}/${i}`] : [];
 }).slice(0,8);
}

let httpHealth;
function healthStore(){
 try{return httpHealth??=require('./http-health.cjs').open(path.join(databaseDirectory,'multiverso.sqlite'));}
 catch{return undefined;}
}
const mediaCatalogKey=position=>Number.isSafeInteger(position.mediaId)?
  Number.isInteger(position.episode)?`tv:${position.mediaId}:${position.season}:${position.episode}`:`movie:${position.mediaId}`:undefined;

async function renewHttpSource(fiche,mediaKey,signal){
 const response=await fetch(ORIGIN+"/api/renew-http",{method:"POST",redirect:"error",signal,
   headers:{"Content-Type":"application/json","X-Prisma-Relay-Control":relayControl},
   body:JSON.stringify({providerId:fiche.providerId,resourceId:fiche.resourceId,mediaKey})});
 if(!response.ok){await response.body?.cancel();return null;}
 return response.json();
}
function prepareHttp(source,signal,lifetime,generation,{requireVideo=true,fragments=false,mediaKey,reuseOpeningResponse=false}={}){
 const ffprobe=path.join(ROOT,'vendor','ffmpeg','ffprobe.exe');
 httpMedia??=require('./http-media.cjs').create();
 const started=performance.now(),provider=source.http?.providerId,health=healthStore();
 if((health?.state(provider,"verify")?.wait_until||0)>Date.now())
   return Promise.reject(require('./http-media.cjs').problem("provider-cooldown"));
 health?.metric(provider,"attempt");
 return httpMedia.prepare(source,signal,lifetime,{
   requireVideo,fragments,reuseOpeningResponse,
   onOpeningReuse:()=>logStreamSync('http-opening-response-reused',{generation,origin:provider}),
   onManifestReuse:()=>logStreamSync('hls-opening-playlist-reused',{generation,origin:provider}),
   ...(mediaKey&&source.http?.renewal?{renew:(fiche,task)=>renewHttpSource(fiche,mediaKey,task)}:{}),
   onRecovery:event=>logStreamSync("http-recovery",{generation,origin:provider,...event}),
   ...(fragments?{onTransfer:event=>logStreamSync('audio-donor-range',{generation,origin:provider,...event})}:{}),
   decode:(url,format,task)=>require('./alternate-audio.cjs').inspectNetwork(ffprobe,url,format,task),
   probeEbml:(url,task)=>require('./ebml-probe.cjs').probe(ffprobe,url,task,64*1024),
   log:event=>logStreamSync('http-media-first-bytes',{generation,origin:provider,...event}),
 }).then(result=>{
   const video=result.metadata.streams.some(track=>track.codec_type==='video');
   health?.observe(provider,"verify","ok");
   health?.metric(provider,"verified",{format:result.format,ms:result.verifyMs});
   if(video)health?.record(mediaKey,source,{format:result.format,range:result.range,state:"available"});
   // The exact authorized relay has already been verified, including its audio tracks.
   require('./alternate-audio.cjs').rememberMetadata(result.url,result.metadata);
   logStreamSync('http-media-verified',{generation,origin:provider,format:result.format,
     range:result.range,ms:result.verifyMs,cached:result.cached});
   return result;
 },error=>{
   const status=error.httpStatus;
   if(!signal.aborted||signal.reason?.name==="TimeoutError"){
     const kind=status===429?"rate":[401,403].includes(status)?"access":
       (status>=500||["timeout","connection-failed","incomplete-response"].includes(error.reason)||signal.reason?.name==="TimeoutError")?"temporary":"hard";
     health?.observe(provider,"verify",kind,{retryMs:error.retryMs});
     if(requireVideo)health?.record(mediaKey,source,{format:source.http?.format,
       state:status===404||status===410||error.reason?.startsWith("expired")?"gone":
         kind==="access"?"restricted":error.incompatible?"incompatible":"temporary"});
   }
   logStreamSync('http-media-failed',{generation,origin:provider,reason:error.reason||error.name,
     status,ms:Math.round(performance.now()-started)});
   throw error;
 });
}

function verificationStore(generation){
 try{
   verificationCache??=require('./verification-cache.cjs').open(path.join(databaseDirectory,'multiverso.sqlite'));
 }catch(error){logStreamSync('verification-cache-unavailable',{generation,reason:error.code});}
 return verificationCache;
}

function donorMemory(context,generation){
 const store=verificationStore(generation);
 return store&&require('./audio-verification.cjs').open(store,{...context.position,mediaId:context.mediaId??context.position.id},
   url=>context.donorLeases?.get(url)?.editionKey?.());
}

function startSourceRace(payload,signal,generation){
 const ffprobe=path.join(ROOT,'vendor','ffmpeg','ffprobe.exe');
 let engine;
 const httpLeases=new Set();
 const race=require('./startup-race.cjs').start({
   position:payload,signal,cache:verificationStore(generation),
   health:source=>{
     const store=healthStore();
     const state=store?.state(source.http?.providerId,"verify");
     const known=store?.known(mediaCatalogKey(payload),source);
     const observed=verificationStore(generation)?.get(qualityKey(source,payload));
     const playback=store?.playbackProfile(source.http?.providerId);
     const reliable=playback&&playback.samples>=3;
     return {known:known?.state==="available",frameMs:known?.state==="available"?store?.firstFrame(mediaCatalogKey(payload),source):undefined,buffer:observed?.grade,
       margin:observed?.margin??(reliable?playback.margin:undefined),
       rate:reliable?(playback.success*playback.samples+2)/(playback.samples+4):
         state&&((state.successes+2)/(state.successes+state.failures+4))};
   },
   scout:async(source,task)=>{
     const client=await (engine??=ensureGoStorm());
     task.throwIfAborted();
     return client.scout(source,task);
   },
   resolvePeer:async(source,task,interactive)=>{
     const client=await (engine??=ensureGoStorm());
     task.throwIfAborted();
     const result=await client.resolve(source,payload.title,payload,task,{interactive,scouting:true});
     return {...result,client};
   },
   primePeer:(result,task)=>result.client.prime(result.url,task,32*1024),
   confirmFrame:(result,task)=>require('./first-frame.cjs').confirm(
     path.join(ROOT,'vendor','ffmpeg','ffmpeg.exe'),result.url,Number(payload.resume)||0,task),

   inspect:async(_url,task,source)=>{
     const prepared=await prepareHttp(source,task,signal,generation,{mediaKey:mediaCatalogKey(payload),reuseOpeningResponse:true});
     if(task.aborted){prepared.release();task.throwIfAborted();}
     httpLeases.add(prepared);
     return {...prepared.metadata,http:prepared};
   },
   readTracks:(url,task)=>require('./ebml-probe.cjs').probe(ffprobe,url,task,512*1024),
   log:(outcome,source,ms,status)=>logStreamSync('source-verification',{
     generation,outcome,status,ms,infoHash:source.infoHash,origin:source.http?.providerId||source.provider,transport:source.kind,
     seeders:source.seeders,languages:source.languages,
   }),
 });
 const release=keep=>{for(const item of httpLeases)if(item!==keep)item.release();httpLeases.clear();};
 return {...race,result:race.result.then(value=>{release(value?.http);return value;},error=>{release();throw error;})};
}

async function play(payload){

 clearSubtitleAudioBuffer();
 const generation=++playGeneration;stopMpv();
 discordMedia={title:payload.title,season:Number.isInteger(payload.season)?payload.season:undefined,
   episode:Number.isInteger(payload.episode)?payload.episode:undefined};
 const playbackStarted=performance.now();
 const suppliedOperation=payload.source?.operationId;
 const operationId=/^[a-z0-9-]{1,64}$/i.test(suppliedOperation||"")?suppliedOperation:crypto.randomUUID();
 operations.set(generation,{id:operationId,started:playbackStarted});
 if(operations.size>80)operations.delete(operations.keys().next().value);
 logStreamSync("play-start",{generation,season:payload.season,episode:payload.episode,cause:payload.startupCause,infoHash:payload.source?.infoHash});currentState={generation,startupToken:payload.startupToken,fullscreen:win.isFullScreen(),pip:!!pipRestore,phase:'resolving',time:Number(payload.resume)||0,duration:0,tracks:[]};publish(currentState);

 let source=payload.source;if(!source||typeof source.url!=='string')throw new Error('Fuente inválida');let url;const torrentSubs=[];

 const abort=new AbortController();
 startupJob=abort;
 function spawnPlayer(input){
   const videoHost=pipRestore&&pipWindow&&!pipWindow.isDestroyed()?pipWindow:win;
   const embeddedHandle=videoSurface().create(videoHost,pipRestore?pipVideoRect(false):mainVideoBounds||undefined);
   const pipe='\\\\.\\pipe\\multiverso-'+crypto.randomUUID();

   const original=/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(payload.originalLanguage||'')?payload.originalLanguage:null;
 const args=['--no-config','--ytdl=no','--panscan='+(win.isFullScreen()?1:0),'--idle='+(!input||source.kind!=='torrent'?'yes':'no'),'--keep-open=yes','--input-cursor=yes','--cursor-autohide=1500','--force-window=immediate','--osc=no','--input-default-bindings=no','--input-vo-keyboard=yes','--wid='+embeddedHandle,'--hwdec=auto-safe','--alang='+(original||'es,spa,es-MX,en,eng'),'--slang=es-419,es-MX,es,spa,es-ES','--secondary-sub-visibility=no','--sub-font=Segoe UI','--sub-bold=yes','--sub-color=#FFFFFF','--sub-outline-size=2.2','--sub-outline-color=#88000000','--sub-back-color=#66000000','--sub-blur=3.0','--sub-shadow-offset=0','--sub-ass-style-overrides=Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H78000000,BackColour=&H99000000,BorderStyle=1,Outline=2.2,Shadow=0,Blur=2.8','--sub-margin-y=40','--cache=yes','--cache-pause-initial=no','--cache-pause-wait=1','--cache-on-disk=no','--cache-secs=90','--demuxer-max-bytes=192MiB','--demuxer-max-back-bytes=24MiB','--input-ipc-server='+pipe,'--title=Luma · '+String(payload.title||'Reproducción').slice(0,200),'--start='+Math.max(0,Number(payload.resume)||0)];

   if(input)args.push('--',input);
   const began=performance.now();
   const process=child(path.join(ROOT,'vendor','mpv','mpv.exe'),args);
   mpv=process;
   return {process,pipe,began,idle:!input};
 }
 const earlyPlayer=source.kind==='torrent'?null:spawnPlayer();
 const manualPeer=source.kind==='torrent'&&payload.engine==='stream-server';
 let startup,httpPlayback;
 if(source.kind!=="torrent"){
   httpPlayback=warmedHttp.take(source,payload,abort.signal);
   if(httpPlayback)logStreamSync("playback-preload-reused",{generation,transport:"http",format:httpPlayback.format});
 }
 const suppliedSources=Array.isArray(payload.startupSources)?payload.startupSources.slice(0,15):[];
 const alternatives=new Set([
   ...suppliedSources.filter(item=>item?.id).map(item=>item.id),
   ...(Array.isArray(payload.alternativeIds)?payload.alternativeIds.slice(0,16).filter(id=>typeof id==='string'):[]),
 ]);
 const startupSession=payload.startupToken?{token:payload.startupToken,alternatives,race:undefined}:undefined;
 startupSources=startupSession;
 if(!manualPeer&&source.kind==='torrent'&&warmTorrent?.expires>Date.now()&&
   warmTorrent.key===require('./verification-cache.cjs').key(source,payload)){
   startup={source,result:warmTorrent.result};
   logStreamSync('playback-preload-reused',{generation,transport:'torrent'});
 }
 if(!manualPeer&&!startup&&!httpPlayback&&require('./startup-race.cjs').needsVerification(payload)){
   const race=startSourceRace(payload,abort.signal,generation);
   if(startupSession)startupSession.race=race;
   race.add([source,...suppliedSources]);
   if(!payload.sourcesPending)race.seal();
   try{startup=await race.result;}
   finally{if(startupSession)startupSession.race=undefined;}
   abort.signal.throwIfAborted();
   if(startup)source=startup.source;
   else if(source.kind!=='torrent')throw new Error('Ninguna fuente de vídeo respondió a tiempo.');
 }
 publish({activeSourceId:source.id});
 if(startup?.result){
    const result=startup.result;
    const client=result.client;
    goStormPlaybackAbort=abort;
    if(result.files){publish({phase:'files',files:result.files});return {files:result.files};}
    const episode=Number.isInteger(payload.episode)&&payload.episode>0;
    if(episode)void client.share(result.hash,false,abort.signal).catch(()=>{});
    if(generation!==playGeneration)return;
    goStormPlayback={generation,client,hash:result.hash,index:result.index,episode,sharing:false,media:cacheMedia(payload,episode),preloadAfter:0};
    publish({engine:'tiramisu',activeSourceHash:result.hash,activeSourceId:source.id});
    if(warmTorrent?.hash===result.hash){
      clearInterval(warmTorrent.timer);
      warmTorrent=null;
    }
    const media=goStormPlayback.media;
    const cacheStarted=performance.now();
    const cache=media?episodeCache:null;
    if(generation!==playGeneration)return;
    const entry=await cache?.register(result,media,true,true).catch(()=>null);
    logStreamSync('startup-cache-ready',{generation,ms:Math.round(performance.now()-cacheStarted),
      outcome:entry?(entry.written===result.length?'warm':'partial'):'direct'});
    if(generation!==playGeneration)return;
    url=entry?.url||result.url;
    // The OpenSubtitles hash needs the last block too. Only use it for
    // already-local data so the subtitle lookup cannot pull rare tail pieces.
    if(entry&&entry.written===result.length&&result.length>=131072){
      void (async()=>{
        let hash=BigInt(result.length);
        const handle=await fs.promises.open(entry.file,'r');
        try{
          for(const start of [0,result.length-65536]){
            const bytes=Buffer.alloc(65536);
            if((await handle.read(bytes,0,bytes.length,start)).bytesRead!==bytes.length)return;
            for(let i=0;i<bytes.length;i+=8)hash+=bytes.readBigUInt64LE(i);
          }
          if(generation===playGeneration)publish({subtitleMovieHash:BigInt.asUintN(64,hash).toString(16).padStart(16,'0')});
        }finally{await handle.close();}
      })().catch(()=>{});
    }
    torrentSubs.push(...result.subtitles);
    let busy=false,firstPiece=false;
    statsTimer=setInterval(async()=>{
      if(busy||generation!==playGeneration)return;
      busy=true;
      try{
        const network=await result.poll();
        if(generation===playGeneration){
          if(!firstPiece&&network.downloaded>0){
            firstPiece=true;
            logStreamSync('engine-first-pieces-observed',{generation,ms:Math.round(performance.now()-playbackStarted),bytes:network.downloaded});
          }
          publish({network});
        }
      }catch{}finally{busy=false;}
    },1500);
 }
 if(source.kind==='torrent'&&!url){
  publish({engine:'stream-server'});
  await ensureEngine();abort.signal.throwIfAborted();

  if(!/^[a-f0-9]{40}$/i.test(source.infoHash||''))throw new Error('Hash inválido');

  const hash=source.infoHash.toLowerCase();

  let busy=false,sidecarsLoaded=false;
  statsTimer=setInterval(async()=>{
    if(busy||generation!==playGeneration)return;
    busy=true;
    try{
      const r=await fetch(`${engineOrigin}/${hash}/stats.json`,{signal:AbortSignal.timeout(2000)});
      if(!r.ok)return;
      const data=await r.json();
      if(generation!==playGeneration)return;
      publish({network:{peers:data.peers,speed:data.downloadSpeed,downloaded:data.downloaded}});
      if(!sidecarsLoaded&&currentState.phase==='playing'&&socket&&data.files?.[source.fileIdx]){
        sidecarsLoaded=true;
        for(const sub of matchingTorrentSubtitles(data.files,source.fileIdx,`${engineOrigin}/${hash}`)){
          command(['sub-add',sub,'auto']);
        }
      }
    }catch{}finally{busy=false;}
  },1500);
  const trackers=(source.trackers||[]).filter(t=>typeof t==='string').map(t=>t.replace(/^tracker:/,''));
  const {selectEpisodeFile,requiresEpisodeProof}=require('./episode-file.cjs');
  const mustVerify=requiresEpisodeProof(source,payload.mediaId);
  if(Number.isInteger(source.fileIdx)&&source.fileIdx>=0&&!mustVerify){
    const query=new URLSearchParams();
    for(const tracker of trackers)query.append('tr',tracker);
    url=`${engineOrigin}/${hash}/${source.fileIdx}?${query}`;
  }else{
  const sparseEpisode=payload.episode&&Number.isFinite(source.seeders)&&source.seeders>0&&source.seeders<5;
  const metadataBudget=sparseEpisode?22000:payload.episode?15000:22000;
  const metadataDeadline=Date.now()+metadataBudget;
  const data=await json(engineOrigin+'/create',{from:`magnet:?xt=urn:btih:${hash}`,announce:trackers,fileMustInclude:source.filename?[source.filename]:[],guessFileIdx:false},metadataBudget,abort.signal);

  let info=data;const deadline=metadataDeadline;

  while(!(info.files||[]).length){
    if(generation!==playGeneration)return;
    if(Date.now()>=deadline)throw new Error('No llegaron los archivos de esta fuente');
    await sleep(Math.min(450,Math.max(1,deadline-Date.now())));
    if(generation!==playGeneration)return;
    try{
      info=await json(`${engineOrigin}/${hash}/stats.json`,undefined,Math.max(1,Math.min(3000,deadline-Date.now())),abort.signal);
    }catch(error){
      if(Date.now()>=deadline)throw error;
    }
  }

  let index=Number.isInteger(source.fileIdx)?source.fileIdx:-1;

  const files=info.files.map((f,i)=>({...f,index:i}));

  if(index<0&&source.filename){const name=source.filename.replace(/\\/g,'/').toLowerCase();const matches=files.filter(f=>[f.path,f.name].some(p=>typeof p==='string'&&(p.replace(/\\/g,'/').toLowerCase()===name||p.replace(/\\/g,'/').toLowerCase().endsWith('/'+name))));if(matches.length===1)index=matches[0].index;}

  const videos=files.filter(f=>/\.(mkv|mp4|webm|avi|m4v|mov|ts)$/i.test(f.name||f.path));

  if(mustVerify||index<0&&Number.isInteger(payload.season)&&Number.isInteger(payload.episode)){
    index=selectEpisodeFile(videos.map(file=>({...file,name:file.path||file.name})),source,payload)?.index??-1;
    if(index<0&&mustVerify)throw new Error('El paquete no identifica el episodio solicitado');
  }
  if(!videos.length)throw new Error('Esta fuente no contiene un archivo de vídeo compatible.');
  if(index<0&&videos.length===1)index=videos[0].index;

  if(index<0){publish({phase:'files',files:videos});return {files:videos};}

  if(!files[index])throw new Error('El índice del archivo no existe en el torrent');

  url=`${engineOrigin}/${hash}/${index}`;

  torrentSubs.push(...matchingTorrentSubtitles(files,index,`${engineOrigin}/${hash}`));

  }
 }else if(!url){
   try{httpPlayback??=startup?.http||await prepareHttp(source,abort.signal,abort.signal,generation,{mediaKey:mediaCatalogKey(payload),reuseOpeningResponse:true});}
   catch(error){
     if(error.reason?.startsWith("expired")||error.reason?.startsWith("renewal-")||[401,403].includes(error.httpStatus))
       throw new Error(require("./http-media.cjs").recoveryMessage(error));
     throw error;
   }
   url=httpPlayback.url;
   if(startup?.http){
     healthStore()?.metric(source.http?.providerId,"won",{format:httpPlayback.format,ms:performance.now()-playbackStarted});
     logStreamSync("http-race-won",{generation,origin:source.http?.providerId,format:httpPlayback.format});
   }
   publish({activeSourceId:source.id,engine:'http'});
 }

 if(generation!==playGeneration)return;

 const externalSubs=torrentSubs.map(url=>({url}));
 for(const sub of (source.subtitles||[]).slice(0,8)){try{externalSubs.push({url:http(sub.url),lang:sub.lang,label:sub.label});}catch{}}
 let subtitlesAdded=false;
 playbackUrl=url;
 alternateAudioContext={source,mediaId:payload.mediaId,httpEditionKey:httpPlayback?.editionKey,bufferedSubtitleAudio:httpPlayback?.bufferedSubtitleAudio,httpSeekable:httpPlayback?.range==="random-access",
   donorUrls:new Map(),attachQueue:Promise.resolve(),
   position:{season:payload.season,episode:payload.episode},title:String(payload.title||'').slice(0,200)};
 const sourceReady=performance.now();
 logStreamSync('play-source-ready',{generation,ms:Math.round(sourceReady-playbackStarted),transport:source.kind});
 const player=earlyPlayer&&earlyPlayer.process.exitCode===null&&earlyPlayer.process.signalCode===null?earlyPlayer:spawnPlayer(url);
 const {pipe,began:mpvStarted,process:thisMpv}=player;
 let mediaOpenedAt=player.idle?sourceReady:mpvStarted;
 if(player.idle)logStreamSync('mpv-startup-overlap',{generation,ms:Math.round(sourceReady-mpvStarted),transport:source.kind});
 let playbackReported=false,audioReported=false,firstDecodeReported=false;
 let previousPointer=screen.getCursorScreenPoint();
 // The native child receives pointer movement over the picture, outside the DOM.
 cursorTimer=setInterval(()=>{
   if(generation!==playGeneration||!win||win.isDestroyed())return;
   const point=screen.getCursorScreenPoint();
   if(point.x===previousPointer.x&&point.y===previousPointer.y)return;
   previousPointer=point;
   const host=pipRestore&&pipWindow&&!pipWindow.isDestroyed()?pipWindow:win;
   if(host.isMinimized()||!host.isVisible())return;
   const bounds=host.getBounds();
   if(point.x>=bounds.x&&point.x<bounds.x+bounds.width&&point.y>=bounds.y&&point.y<bounds.y+bounds.height){
     win.webContents.send('player:pointer-move');
   }
 },90);
 let failed=false,lastPosition=-1,lastMovement=Date.now(),recovery,reopens=0;
 const recoveryMessage=()=>require('./http-media.cjs').recoveryMessage(httpPlayback?.failure(),httpPlayback?.range);
 const tryHttpRecovery=()=>{
   if(recovery)return true;
   if(!httpPlayback||reopens>=2||!socket||socket.destroyed||generation!==playGeneration||abort.signal.aborted)return false;
   const reason=httpPlayback.takeRecovery();
   if(!reason)return false;
   reopens++;
   const time=Math.max(0,Number(currentState.time)||Number(payload.resume)||0);
   const paused=!!currentState.paused;
   const tracks=(currentState.tracks||[]).filter(track=>track.selected);
   recovery={started:performance.now(),reason,tracks,switching:true};
   lastMovement=Date.now();
   logStreamSync("http-recovery",{generation,origin:source.http?.providerId,outcome:"retry-mpv",reason});
   publish({phase:"loading",error:undefined});
   const recoverySignal=AbortSignal.any([abort.signal,AbortSignal.timeout(8000)]);
   void require('./http-recovery.cjs').reopen(confirmedCommand,httpPlayback,{time,paused,tracks},recoverySignal,()=>{
     if(recovery)recovery.switching=false;
   }).catch(()=>{
     if(generation!==playGeneration||abort.signal.aborted)return;
     recovery=undefined;
     logStreamSync("http-recovery",{generation,origin:source.http?.providerId,outcome:"definitive",reason:"mpv-reload-failed"});
     publish({phase:"error",error:recoveryMessage()});
   });
   return true;
 };
 const {startupStallBudget}=require('./startup-race.cjs');
 let lastBytes=null,lastBytesAt=0,fileLoaded=false,bufferSample,lastGrade;
 let cacheSpeed,margin;
 const playbackSampleId=require('node:crypto').randomUUID();
 const speedSamples=[];
 const saveHealth=()=>{
   if(lastGrade&&httpPlayback)healthStore()?.samplePlayback(source.http?.providerId,playbackSampleId,lastGrade,margin);
   const store=verificationStore(generation),id=qualityKey(source,payload);
   if(!store)return;
   const previous=store.get(id);
   store.put(id,{grade:lastGrade||previous?.grade,margin:margin??previous?.margin},15*60*1000);
 };
 const bufferStalls=watchBufferStalls();
 let raisedResumeBuffer=false;
 publish({phase:'loading'});

 const watchdog=setInterval(()=>{
   if(generation!==playGeneration){clearInterval(watchdog);return;}
   const now=Date.now();
   if(Number.isFinite(currentState.time)&&(currentState.time!==lastPosition||
     currentState.phase==='playing'&&currentState.paused)){
     lastPosition=currentState.time;
     lastMovement=now;
   }
   const {downloaded,speed}=currentState.network||{};
   if(Number.isFinite(downloaded)){
     if(lastBytes!==null&&downloaded>lastBytes)lastBytesAt=now;
     lastBytes=downloaded;
   }
   const receiving=Number(speed)>=32*1024||now-lastBytesAt<3500;
   const hasAlternative=[...alternatives].some(id=>id!==source.id);
   if(currentState.phase==='playing'){
     if(httpPlayback?.totalBytes&&!currentState.paused&&!currentState.seeking&&!recovery&&
       Number.isFinite(cacheSpeed)&&cacheSpeed>0&&speedSamples.length<12){
       speedSamples.push(cacheSpeed);
       if(speedSamples.length===5||speedSamples.length===12){
         margin=transferMargin(speedSamples,httpPlayback.totalBytes,currentState.duration);
         if(Number.isFinite(margin)&&margin>0){
           saveHealth();
           logStreamSync('http-transfer-margin',{generation,origin:source.http?.providerId,
             rate:Math.round(margin*100)/100,count:speedSamples.length});
         }
       }
     }
     if(bufferSample?.count>=8)bufferSample=undefined;
     const grade=observePlayback(bufferSample,currentState);
     bufferSample=grade||undefined;
     if(grade?.grade&&grade.grade!==lastGrade){
       lastGrade=grade.grade;
       saveHealth();
       logStreamSync('playback-buffer-quality',{generation,transport:source.kind,outcome:lastGrade,
         sampleSeconds:currentState.cachedSeconds,count:grade.stalls});
     }
   }
   const stall=bufferStalls(currentState,now);
   if(stall.adjust&&!raisedResumeBuffer){
     raisedResumeBuffer=true;
     command(['set_property','options/cache-pause-wait',margin>=1.5?2:margin>0&&margin<1.15?5:3]);
   }
   if(!failed&&stall.repeated&&hasAlternative){
     failed=true;
     lastGrade='thin';saveHealth();
     logStreamSync('playback-buffer-failover',{generation,transport:source.kind,count:stall.count});
     publish({phase:'error',failureReason:'repeated-buffering',error:'La fuente se detuvo varias veces. Buscando otra fuente.'});
     expectedExits.add(thisMpv);
     thisMpv.kill();
     return;
   }
   const activeStall=lastGrade==='thin'&&currentState.buffering&&hasAlternative&&!currentState.seeking;
   const limit=currentState.phase==='loading'?
     startupStallBudget({episode:!!payload.episode,receiving,fileLoaded,hasAlternative}):
     (activeStall?11000:receiving||source.kind!=='torrent'?45000:24000);
   if(!failed&&now-lastMovement>=limit&&['loading','playing'].includes(currentState.phase)){
     if(!recovery&&tryHttpRecovery())return;
     if(recovery)logStreamSync("http-recovery",{generation,origin:source.http?.providerId,outcome:"definitive",reason:"mpv-timeout"});
     recovery=undefined;
     failed=true;
     if(currentState.phase==='loading')logStreamSync('startup-stall',{
       generation,ms:Math.round(performance.now()-mpvStarted),bytes:lastBytes,
       reason:fileLoaded?'frame-missing':'file-not-loaded',transport:source.kind,
     });
     publish({phase:'error',error:httpPlayback?recoveryMessage():'Esta fuente dejó de entregar vídeo reproducible.'});
     expectedExits.add(thisMpv);
     thisMpv.kill();
   }
 },1000);

 thisMpv.once('exit',()=>clearInterval(watchdog));



 thisMpv.on('exit',(code)=>{
   if(generation!==playGeneration)return;
   clearInterval(pauseFade);
   pauseFade=null;
   clearInterval(cursorTimer);
   cursorTimer=null;
   clearInterval(statsTimer);
   statsTimer=null;
   if(failed||currentState.phase==='error')return;
   if(currentState.phase==='ended')return;
   const interrupted=code!==0||currentState.phase==='loading'||
     (currentState.duration>0&&currentState.duration-currentState.time>2);
   publish({phase:interrupted?'error':'closed',error:interrupted?'El reproductor se cerró antes de terminar. Puedes elegir otra fuente.':undefined});
 });

 thisMpv.on('error',e=>{if(generation===playGeneration)publish({phase:'error',error:e.message});});

 const deadline=Date.now()+12000;
 let connected=null;

 while(Date.now()<deadline){if(generation!==playGeneration)return;try{connected=await new Promise((resolve,reject)=>{const s=net.createConnection(pipe);s.once('connect',()=>{s.removeListener('error',reject);resolve(s);});s.once('error',e=>{s.destroy();reject(e);});});break;}catch{await sleep(performance.now()-mpvStarted<500?35:150);}}

 if(generation!==playGeneration){connected?.destroy();return;}
 if(!connected){thisMpv.kill();throw new Error('No se pudo conectar con mpv');}
 socket=connected;let buffer='';
 logStreamSync('mpv-ipc-ready',{generation,ms:Math.round(performance.now()-mpvStarted)});
 command(['set_property','panscan',win.isFullScreen()?1:0]);
 command(['define-section','multiverso','SPACE cycle pause\nMBTN_LEFT cycle pause','force']);
 command(['enable-section','multiverso']);
 let lastTimelineUpdate=0,firstPosition;
 const finishPlayback=()=>{
   if(recovery)return;
   if(!['loading','playing'].includes(currentState.phase))return;
   const {duration,time}=currentState;
   const hasPosition=Number.isFinite(duration)&&duration>0&&Number.isFinite(time);
   if((hasPosition&&duration-time>2)||(!hasPosition&&(payload.episode||httpPlayback?.failure()))){
     if(!recovery&&tryHttpRecovery())return;
     if(httpPlayback?.failure()){
       recovery=undefined;
       publish({phase:'error',error:recoveryMessage()});
       return;
     }
     publish({phase:'error',error:'La fuente se interrumpió antes del final. Se conserva tu posición.'});
     return;
   }
   publish({phase:'ended'});
 };

 socket.on('error',()=>{});socket.on('data',chunk=>{buffer+=chunk.toString();let newline;while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);try{const e=JSON.parse(line);if(e.request_id&&pendingCommands.has(e.request_id)){const p=pendingCommands.get(e.request_id);clearTimeout(p.timer);pendingCommands.delete(e.request_id);e.error==='success'?p.resolve(e.data):p.reject(new Error('mpv: '+e.error));}if(generation!==playGeneration)continue;if(e.event==='property-change'){const map={'time-pos':'time','duration':'duration','pause':'paused','track-list':'tracks','paused-for-cache':'buffering','seeking':'seeking','demuxer-cache-duration':'cachedSeconds','audio-delay':'audioDelay','sub-delay':'subDelay','sub-speed':'subSpeed','cache-buffering-state':'bufferPercent','volume':'volume','speed':'speed','mute':'muted','panscan':'panscan','container-fps':'videoFps'};if(e.name==='time-pos'){
   if(Number.isFinite(e.data)){
     firstPosition??=e.data;
     if(currentState.phase==='loading'&&e.data>firstPosition+.12)publish({phase:'playing',time:e.data});
     currentState.time=e.data;
   }
   if(Date.now()-lastTimelineUpdate>=180){lastTimelineUpdate=Date.now();publish({});}
 }else if(e.name==='cache-speed'){
   cacheSpeed=e.data;
 }else if(e.name==='audio-params'&&e.data?.samplerate&&!audioReported){
   audioReported=true;logStreamSync('mpv-audio-configured',{generation,ms:Math.round(performance.now()-playbackStarted)});
 }else if(e.name==='eof-reached'&&e.data===true)finishPlayback();
 else if(e.name==='eof-reached'&&e.data===false&&currentState.phase==='ended')publish({phase:'playing'});
 else if(map[e.name])publish({[map[e.name]]:e.data});}if(e.event==='playback-restart'&&!subtitlesAdded){
   subtitlesAdded=true;
   for(const sub of externalSubs){
     const args=sub.lang?['sub-add',sub.url,'auto',String(sub.label||sub.lang).slice(0,120),String(sub.lang).slice(0,20)]:['sub-add',sub.url,'auto'];
     void confirmedCommand(args,true).catch(()=>{});
   }
 }if(e.event==='playback-restart'&&!playbackReported){playbackReported=true;if(httpPlayback)healthStore()?.metric(source.http?.providerId,'played',{format:httpPlayback.format,ms:performance.now()-playbackStarted});logStreamSync('mpv-first-playback-restart',{generation,ms:Math.round(performance.now()-playbackStarted),rssMiB:Math.round(process.memoryUsage().rss/1048576)});}if(e.event==='file-loaded'&&recovery){
   subtitlesAdded=false;
   for(const track of recovery.tracks){
     const external=track['external-filename'];
     if(track.external&&typeof external==='string'&&external){
       const action=track.type==='audio'?'audio-add':track.type==='sub'?'sub-add':null;
       if(action)command([action,external,'select',track.title||'',track.lang||'']);
     }
   }
 }if(e.event==='file-loaded'&&!fileLoaded){
   fileLoaded=true;
   logStreamSync('mpv-file-loaded',{generation,ms:Math.round(performance.now()-playbackStarted)});
 }if(e.event==='playback-restart'&&recovery){
   logStreamSync('http-recovery',{generation,origin:source.http?.providerId,outcome:'mpv-resumed',reason:recovery.reason,
     ms:Math.round(performance.now()-recovery.started)});
   httpPlayback.clearRecovery();
   recovery=undefined;
 }if(e.event==='playback-restart'){
   if(currentState.phase==='loading')publish({phase:'playing',seeking:false});
   else if(currentState.seeking)publish({seeking:false});
 }
 if(e.event==='seek'&&currentState.phase==='playing'){
   subtitleSyncJob?.abort('playback');
   publish({seeking:true,subtitleSeekRevision:(currentState.subtitleSeekRevision||0)+1});
 }
 if(e.event==='playback-restart'&&!firstDecodeReported){
   firstDecodeReported=true;
   if(httpPlayback)healthStore()?.recordFrame(mediaCatalogKey(payload),source,performance.now()-mediaOpenedAt);
   void Promise.all(['video-params','video-codec','track-list'].map(name=>confirmedCommand(['get_property',name]).catch(()=>null)))
     .then(([video,codec,tracks])=>{
       if(generation!==playGeneration||!video||!Number.isInteger(video.w)||!Number.isInteger(video.h)||video.w<1||video.h<1)return;
       const {trackLanguage}=require('./track-language.cjs');
       const languages=type=>[...new Set((tracks||[]).filter(track=>track.type===type&&!track.external)
         .map(track=>trackLanguage(track.lang,track.title)).filter(code=>code!=='und'&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(code)))].sort().slice(0,16);
       const videoCodec=tracks?.find(track=>track.type==='video'&&track.selected)?.codec||codec;
       publish({playbackFacts:{transport:source.kind,width:video.w,height:video.h,
         codec:typeof videoCodec==='string'&&/^[a-z0-9_.-]{1,32}$/i.test(videoCodec)?videoCodec:undefined,
         audio:languages('audio'),subtitles:languages('sub')}});
     }).catch(()=>{});
   logStreamSync('mpv-open-to-frame',{generation,ms:Math.round(performance.now()-mediaOpenedAt)});
   logStreamSync('play-to-first-frame',{generation,ms:Math.round(performance.now()-playbackStarted),transport:source.kind});
 }
 if(e.event==='end-file'&&e.reason==='eof')finishPlayback();
 if(e.event==='end-file'&&e.reason==='error'){
   logStreamSync("mpv-file-error",{generation,reason:"source-read-error"});
   if(recovery?.switching)continue;
   if(recovery){
     recovery=undefined;
     logStreamSync("http-recovery",{generation,origin:source.http?.providerId,outcome:"definitive",reason:"mpv-reload-failed"});
     publish({phase:"error",error:recoveryMessage()});
   }else if(!tryHttpRecovery())publish({phase:"error",error:httpPlayback?.failure()?recoveryMessage():e.error||"No se pudo reproducir el archivo"});
 }}catch{}}});

 ['time-pos','duration','pause','track-list','eof-reached','seeking','paused-for-cache','demuxer-cache-duration','audio-delay','sub-delay','sub-speed','cache-buffering-state','volume','speed','mute','panscan','container-fps','audio-params',...(httpPlayback?.totalBytes?['cache-speed']:[])].forEach((p,i)=>command(['observe_property',i+1,p]));
 if(player.idle){mediaOpenedAt=performance.now();command(['loadfile',url,'replace']);}
 return {started:true};

}

ipcMain.handle('player:startup-sources',(e,{token,sources,done}={})=>{
 trusted(e);
 if(!startupSources||!token||token!==startupSources.token)return;
 if(Array.isArray(sources)){
   const candidates=sources.slice(0,16);
   for(const source of candidates)if(source?.id)startupSources.alternatives.add(source.id);
   startupSources.race?.add(candidates);
 }
 if(done)startupSources.race?.seal();
});
ipcMain.handle('player:play',async(e,p)=>{trusted(e);const expected=playGeneration+1;try{return await play(p);}catch(error){if(expected===playGeneration){stopMpv();publish({phase:'error',error:error.message});}throw error;}});

ipcMain.handle('player:episode-share',async(event,generation)=>{
 trusted(event);
 const playing=goStormPlayback;
 if(!playing?.episode||playing.generation!==generation||playing.sharing)return false;
 await playing.client.share(playing.hash,true,goStormPlaybackAbort?.signal);
 if(goStormPlayback!==playing)return false;
 playing.sharing=true;
 publish({sharing:true});
 return true;
});
ipcMain.handle('player:episode-preload',async(event,data)=>{
 trusted(event);
 const generation=data?.generation;
 const playing=goStormPlayback;
 if(nextEpisodeJob||!canPreload(generation,true,12))return false;
 if(!Number.isInteger(data.season)||!Number.isInteger(data.episode)||!Array.isArray(data.sources))return false;
 if(currentState.engine==='http'){
   const mediaId=alternateAudioContext?.mediaId;
   const source=data.sources.find(item=>item&&item.kind!=='torrent'&&typeof item.url==='string');
   if(!source||!Number.isSafeInteger(mediaId)||!alternateAudioContext.position.episode)return false;
   const abort=new AbortController();
   nextEpisodeJob=abort;
   const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(5000)]);
   const started=performance.now();
   let ready;
   const position={mediaId,season:data.season,episode:data.episode};
   try{
     ready=await prepareHttp(source,signal,appLifetime.signal,generation,{mediaKey:mediaCatalogKey(position)});
     if(!canPreload(generation,true,12))return false;
     logStreamSync('next-episode-http-verified',{generation,season:data.season,episode:data.episode,
       ms:Math.round(performance.now()-started),format:ready.format});
     warmedHttp.keep(source,position,ready);
     ready=undefined;
     return source.id;
   }catch{return false;}
   finally{ready?.release();if(nextEpisodeJob===abort)nextEpisodeJob=null;}
 }
 if(!playing?.episode||playing.generation!==generation)return false;
 const abort=new AbortController();
 nextEpisodeJob=abort;
 const started=performance.now();
 publish({nextEpisode:'loading'});
 try{
   for(const source of data.sources.filter(source=>source?.kind==='torrent').slice(0,2)){
     if(abort.signal.aborted||goStormPlayback!==playing)return false;
     try{
       const result=await playing.client.resolve(source,String(data.title||'').slice(0,200),{...data,mediaId:playing.media?.id},abort.signal,
         {interactive:false,timeout:9000});
       if(result.hash!==playing.hash)await playing.client.share(result.hash,false,abort.signal).catch(()=>{});
       const cache=await getEpisodeCache();
       if(abort.signal.aborted||goStormPlayback!==playing)return false;
       const media=playing.media&&{type:'tv',id:playing.media.id,season:data.season,episode:data.episode};
       const entry=await cache?.register(result,media).catch(()=>null);
       if(abort.signal.aborted||goStormPlayback!==playing)return false;
       let primed=false;
       if(entry){
         const primeSignal=AbortSignal.any([abort.signal,AbortSignal.timeout(14000)]);
         try{primed=await cache.fill(entry,primeSignal,()=>canPreload(playing.generation,true,12),4*1024*1024);}
         catch{if(abort.signal.aborted)return false;}
       }else if(canPreload(playing.generation,true,12)){
         await playing.client.prime(result.url,abort.signal);
         primed=true;
       }
       else return false;
       if(abort.signal.aborted||goStormPlayback!==playing)return false;
       logStreamSync('next-episode',{generation:data.generation,season:data.season,episode:data.episode,primed,ms:Math.round(performance.now()-started)});
       if(primed)rememberWarmTorrent(result,source,{mediaId:playing.media?.id,season:data.season,episode:data.episode},playing.client);
       publish({nextEpisode:primed?'ready':'loading'});
       return source.id;
     }catch{}
   }
   logStreamSync('next-episode-unavailable',{generation:data.generation,ms:Math.round(performance.now()-started)});
   if(goStormPlayback===playing)publish({nextEpisode:undefined});
   return false;
 }finally{
   if(abort.signal.aborted&&goStormPlayback===playing)publish({nextEpisode:undefined});
   if(nextEpisodeJob===abort)nextEpisodeJob=null;
 }
});
ipcMain.handle('player:episode-pause-preload',event=>{
 trusted(event);
 if(currentState.buffering)episodeCache?.pauseNext();
});

ipcMain.handle('player:stop',(e,keepFullscreen)=>{
 trusted(e);
 playGeneration++;
 stopMpv();
 currentState={phase:'closed',fullscreen:win.isFullScreen(),pip:!!pipRestore};
 discordMedia=undefined;
 discordPresence.setPlayback(null);
 if(pipRestore&&keepFullscreen!==true)restorePictureInPicture();
 if(keepFullscreen!==true&&win.isFullScreen())win.setFullScreen(false);
 publish(currentState);
 return true;
});

ipcMain.handle('player:command',async(e,name,value,generation)=>{trusted(e);if(generation!==undefined&&generation!==playGeneration)return false;const props={audio:'aid',subtitle:'sid',volume:'volume',speed:'speed',audioDelay:'audio-delay',subDelay:'sub-delay'};if(name==='fullscreen')return toggleWindowFullscreen();if(name==='pip')return togglePictureInPicture();if(name==='seek'&&Number.isFinite(value))return confirmedCommand(['seek',Math.max(0,value),'absolute+exact']);if(name==='mute')return confirmedCommand(['cycle','mute']);if(name==='pause')return confirmedCommand(typeof value==='boolean'?['set_property','pause',value]:['cycle','pause']);if(name==='subReset'){
 subtitleSyncJob?.abort();
 subtitleDelayOwner='manual';
 subtitleDelayTracks=selectedSubtitleId(currentState.tracks);
 await subtitleReset;
 if(generation!==undefined&&generation!==playGeneration)return false;
 return Promise.all([confirmedCommand(['set_property','sub-speed',1]),confirmedCommand(['set_property','sub-delay',0])]);
}if(name==='panscan'&&(value===0||value===1))return confirmedCommand(['set_property','panscan',value]);if(props[name]&&(Number.isFinite(value)||value==='no')){if(name==='subDelay'){subtitleDelayOwner='manual';subtitleDelayTracks=selectedSubtitleId(currentState.tracks);subtitleSyncJob?.abort();await subtitleReset;}await confirmedCommand(['set_property',props[name],value]);if(name==='audio'){if(generation!==undefined&&generation!==playGeneration)return false;const track=currentState.tracks?.find(track=>track.type==='audio'&&track.id===value);const imported=alternateAudioTracks.get(audioPathKey(track?.['external-filename'],track?.['ff-index']));await confirmedCommand(['set_property','audio-delay',imported?.delay||0]);}if(name==='subtitle'&&value!=='no')await confirmedCommand(['set_property','sub-visibility',true]);return;}throw new Error('Control no permitido');});
ipcMain.handle('player:pause-card',(event,card)=>{
 trusted(event);
 if(card?.generation!==playGeneration)return;
 clearInterval(pauseFade);
 pauseFade=null;
 if(!socket||socket.destroyed)return;
 if(!card.visible||!currentState.paused){
   command(['osd-overlay',37,'none','']);
   return;
 }
 const frame=require('./pause-overlay.cjs');
 const started=Date.now();
 const draw=()=>{
   if(card.generation!==playGeneration||!currentState.paused||!socket||socket.destroyed){
     clearInterval(pauseFade);pauseFade=null;return;
   }
   const {width,height}=win.getContentBounds();
   const canvas=Math.max(480,Math.round(width/Math.max(1,height)*720));
   const opacity=card.instant?1:Math.min(1,(Date.now()-started)/360);
   command(frame(card,canvas,1-Math.pow(1-opacity,2)));
   if(opacity>=1){clearInterval(pauseFade);pauseFade=null;}
 };
 pauseFade=setInterval(draw,33);
 draw();
});

ipcMain.handle('player:cancel-alternate-audio',(event,generation)=>{
 trusted(event);
 if(generation===playGeneration)alternateAudioJob?.abort('cancelled');
});

function audioCandidates(sources,exclude,limit){
 const seen=new Set();
 const candidates=[];
 for(const source of sources.slice(0,64)){
   const hints={quality:Number.isFinite(source?.quality)?source.quality:undefined,
     seeders:Number.isFinite(source?.seeders)?Math.max(0,source.seeders):undefined,
     audioScore:Number.isFinite(source?.audioScore)?Math.max(0,Math.min(3,source.audioScore)):0,
     edition:typeof source?.edition==='string'&&/^[a-z0-9_.-]{1,40}$/i.test(source.edition)?source.edition:undefined};
   if(['http','hls','dash'].includes(source?.kind)){
     try{
       const url=new URL(source.url);
       if(!['http:','https:'].includes(url.protocol)||url.username||url.password||source.url.length>8000||seen.has(donorFileKey(source)))continue;
       seen.add(donorFileKey(source));candidates.push({id:source.id,kind:source.kind,url:source.url,http:source.http,filename:source.filename,...hints});
       if(candidates.length===limit)break;
     }catch{}
     continue;
   }
   const hash=String(source?.infoHash||'').toLowerCase();
   const key=donorFileKey(source);
   if(source?.kind!=='torrent'||!/^[a-f0-9]{40}$/.test(hash)||hash===String(exclude||'').toLowerCase()||seen.has(key))continue;
   seen.add(key);
   candidates.push({kind:'torrent',infoHash:hash,...hints,
     episodePack:source.episodePack===true,
     episodeNumbering:source.episodeNumbering,
     fileIdx:Number.isInteger(source.fileIdx)&&source.fileIdx>=0?source.fileIdx:undefined,
     filename:typeof source.filename==='string'?source.filename.slice(0,500):undefined,
     ...(typeof source.name==='string'?{name:source.name.slice(0,500)}:{}),
     trackers:(Array.isArray(source.trackers)?source.trackers:[]).slice(0,20).filter(tracker=>
       typeof tracker==='string'&&tracker.length<500&&/^(?:tracker:)?(?:https?|udp|wss?):\/\//i.test(tracker))});
   if(candidates.length===limit)break;
 }
 return candidates;
}

const validAudioLanguage=language=>typeof language==='string'&&language!=='und'&&/^(?:[a-z]{2,3}|es-ES|es-419)$/.test(language);
function donorFileKey(source){
 if(source?.kind!=='torrent')return require('./http-source.cjs').identity(source)||'';
 return JSON.stringify([String(source?.infoHash||'').toLowerCase(),
   Number.isInteger(source?.fileIdx)?source.fileIdx:null,
   typeof source?.filename==='string'?source.filename.replace(/\\/g,'/').toLowerCase():null]);
}
function findHttpDonor(context,candidates,url){
 return candidates.find(source=>source.kind!=='torrent'&&context.donorUrls.get(donorFileKey(source))===url);
}
async function resolveTrackDonor(client,context,source,signal,fragments=true){
 signal.throwIfAborted();
 if(source.kind!=='torrent'){
   const key=donorFileKey(source);
   const known=context.donorUrls.get(key);
   if(known&&(!fragments||context.donorLeases?.get(known)?.fragments))return known;
   const lifetime=context.donorLifetime??=new AbortController();
   const point={mediaId:context.mediaId??context.position.id,...context.position};
   const ready=await prepareHttp(source,signal,lifetime.signal,playGeneration,{requireVideo:false,fragments,mediaKey:mediaCatalogKey(point)});
   if(signal.aborted){ready.release();signal.throwIfAborted();}
   (context.donorLeases??=new Map()).set(ready.url,{...ready,fragments,source});
   context.donorUrls.set(key,ready.url);
   return ready.url;
 }
 client=await client;
 signal.throwIfAborted();
 if(!client)throw new Error('GoStorm no está disponible');
 const key=donorFileKey(source),cached=context.donorUrls.get(key);
 if(typeof cached==='string')return Promise.resolve(cached);
 const lifetime=context.donorLifetime??=new AbortController();
 return client.resolve(source,context.title,{...context.position,mediaId:context.mediaId??context.position.id},AbortSignal.any([signal,lifetime.signal]),{interactive:false,timeout:8500})
   .then(result=>{signal.throwIfAborted();context.donorUrls.set(key,result.url);return result.url;});
}

ipcMain.handle('player:alternate-audio',async(event,{generation,language,sources,background=false,discoveryPending=false,httpOnly=false}={})=>{
 trusted(event);
 const context=alternateAudioContext;
 if(generation!==playGeneration||currentState.phase!=='playing'||!context||!playbackUrl||!socket)
   throw new Error('Inicia la reproducción antes de buscar audio.');
 if(!validAudioLanguage(language)||!Array.isArray(sources))
   throw new Error('Idioma o fuentes inválidos.');
 if(currentState.seeking||currentState.buffering||alternateAudioJob)return {added:false,retry:true};
 if(!background&&alternateSubtitleJob?.automatic){
   alternateSubtitleJob.abort();
   alternateSubtitleJob=undefined;
 }
 if(alternateSubtitleJob)return {added:false,retry:true};
 const {trackLanguage,matchesTrackLanguage}=require('./track-language.cjs');
 const included=currentState.tracks?.find(track=>track.type==='audio'&&
   (trackLanguage(track.lang,track.title)===language||
    (!background||language!=='es-419')&&matchesTrackLanguage(language,trackLanguage(track.lang,track.title))));
 if(included&&!httpOnly)return {added:true,included:true,id:included.id,language:trackLanguage(included.lang,included.title)};
 if(!(currentState.duration>=70)||!Number.isFinite(currentState.time))throw new Error('Espera a que se cargue la duración del vídeo.');
 if(alternateAudioTracks.size>=5)throw new Error('Ya se añadieron cinco pistas en esta reproducción.');
 const reference=(currentState.tracks||[]).find(track=>track.type==='audio'&&track.selected&&!track.external&&Number.isInteger(track['ff-index']))
   ||(currentState.tracks||[]).find(track=>track.type==='audio'&&!track.external&&Number.isInteger(track['ff-index']));
 if(!Number.isInteger(reference?.['ff-index']))throw new Error('La fuente actual necesita una pista de referencia.');
 const savedKey=audioPreparationKey(context.mediaId,context.position.season,context.position.episode,language);
 const saved=httpOnly?undefined:audioResume.get(savedKey);
 const videoHash=goStormPlayback?.hash||context.source.infoHash;
 const videoIndex=goStormPlayback?.index??context.source.fileIdx;
 const webKey=context.httpEditionKey?.();
 const sameVideo=videoHash&&Number.isInteger(videoIndex)?saved?.videoHash===videoHash&&saved.videoIndex===videoIndex:
   !!webKey&&saved?.webKey===webKey;
 const referenceIndex=reference['ff-index'];
 const canRestore=saved&&sameVideo&&saved.referenceIndex===referenceIndex&&Math.abs(saved.duration-currentState.duration)<2&&
   (!background||language!=='es-419'||saved.match?.language===language);
 const eligible=httpOnly?sources.filter(source=>source&&source.kind!=='torrent'):sources;
 const candidates=audioCandidates(saved?.donor?[saved.donor,...eligible]:eligible,videoHash,24);
 if(!candidates.length&&!canRestore&&!discoveryPending)throw new Error('No hay otras fuentes para este título.');
 const job=new AbortController();
 const player=mpv;
 logStreamSync('audio-search-start',{generation,languages:[language],count:candidates.length});
 const signal=AbortSignal.any([job.signal,AbortSignal.timeout(70_000)]);
 const status=message=>{if(generation===playGeneration)publish({alternateAudio:message});};
 job.background=background===true;
 job.generation=generation;
 job.language=language;
 let discoveryTimer;
 const additionalCandidates=!httpOnly&&discoveryPending===true?new Promise(resolve=>{
   job.addSources=items=>{
     clearTimeout(discoveryTimer);job.addSources=undefined;
     resolve(audioCandidates(items,videoHash,8));
   };
   discoveryTimer=setTimeout(()=>job.addSources?.([]),2500);
 }):undefined;
 alternateAudioJob=job;
 const started=performance.now();
 let stage='search';
 subtitleSyncJob?.abort();
 try{
   status('Buscando el idioma en otras fuentes…');
   let client;
   const resolveDonor=(source,signal)=>resolveTrackDonor(source.kind==='torrent'?(client??=ensureGoStorm().catch(()=>null)):undefined,context,source,signal);
   signal.throwIfAborted();
   const ffmpegDir=path.join(ROOT,'vendor','ffmpeg');
   const warmed=httpOnly?undefined:preparedAudio.get(audioPreparationKey(context.mediaId,context.position.season,context.position.episode,language));
   const useWarm=warmed&&(!job.background||language!=='es-419'||warmed.match.language===language)&&warmed.expires>Date.now()&&warmed.hash===videoHash&&warmed.index===videoIndex&&
     warmed.referenceIndex===referenceIndex&&Math.abs(warmed.duration-currentState.duration)<2;
   let match=useWarm?warmed.match:null;
   if(match&&warmed.donor){
     try{match={...match,url:await resolveDonor(warmed.donor,signal)};}
     catch{signal.throwIfAborted();match=null;}
   }
   if(!match&&canRestore){
     try{
       const url=await resolveDonor(saved.donor,AbortSignal.any([signal,AbortSignal.timeout(5500)]));
       match={...saved.match,url};
     }catch{signal.throwIfAborted();}
   }
   const reused=!!match;
   const seriesKey=(context.position.episode?'tv:':'movie:')+context.mediaId+':'+language;
   const learned=audioResume.get(seriesKey);
   const discover=()=>require('./alternate-audio.cjs').find({
     ffmpeg:path.join(ffmpegDir,'ffmpeg.exe'),ffprobe:path.join(ffmpegDir,'ffprobe.exe'),
     reference:{url:playbackUrl,index:reference['ff-index'],language:reference.lang,title:reference.title,fps:currentState.videoFps},position:currentState.time,duration:currentState.duration,
     candidates,language,signal,onStatus:status,additionalCandidates,preferredDonor:learned,
     memory:donorMemory(context,generation),
     referenceIdentity:videoHash&&Number.isInteger(videoIndex)?
       [videoHash,videoIndex,referenceIndex,currentState.duration,currentState.videoFps??null]:
       webKey?['http-verified',webKey,referenceIndex,currentState.duration,currentState.videoFps??null]:null,
     exactLanguage:(job.background||httpOnly)&&language==='es-419',concurrency:2,
     alignmentHint:source=>learned?.hash&&source.infoHash===learned.hash?learned:undefined,
     onDiagnostic:details=>logStreamSync('audio-candidate',{generation,language,...details}),
     onTrace:details=>logStreamSync('audio-stage',{generation,language,...details}),
     resolve:resolveDonor,
   });
   match??=await discover();
   signal.throwIfAborted();
   if(player!==mpv||generation!==playGeneration)throw new Error('El vídeo cambió.');
   status('Abriendo el audio en el reproductor…');
   stage='attach';
   const attachStarted=performance.now();
   let readyMatch,prepareMs=0,applyMs=0;
   const attach=async()=>{
     signal.throwIfAborted();
     const lease=context.donorLeases?.get(match.url);
     lease?.promote();
     if(lease)lease.fragments=false;
     const preparation=performance.now();
     readyMatch=await normalizeAudio(match,currentState.duration,signal);
     prepareMs+=performance.now()-preparation;
     signal.throwIfAborted();
     job.applying=true;
     const applying=performance.now();
     try{return await attachAudio({...readyMatch,editionRate:match.rate||1},language,generation,player,signal);}
     finally{applyMs+=performance.now()-applying;job.applying=false;}
   };
   const pending=context.attachQueue.then(attach);
   context.attachQueue=pending.catch(()=>{});
   let selected;
   try{selected=await pending;}
   catch(error){
     if(!reused||!candidates.length)throw error;
     signal.throwIfAborted();
     status('Buscando otra edición del audio…');
     match=await discover();
     selected=await attach();
   }
   logStreamSync('audio-applied',{generation,ms:Math.round(performance.now()-attachStarted),prepareMs:Math.round(prepareMs),applyMs:Math.round(applyMs),delay:match.delay,rate:match.rate,confidence:match.confidence});
   if(videoHash&&Number.isInteger(videoIndex)&&generation===playGeneration){
     if(preparedAudio.size>=24)preparedAudio.delete(preparedAudio.keys().next().value);
     const donor=readyMatch.url===match.url?findHttpDonor(context,[...candidates,...(match.donor?[match.donor]:[]),...(warmed?.donor?[warmed.donor]:[])],match.url):undefined;
     preparedAudio.set(savedKey,{match:donor?{...readyMatch,url:undefined}:readyMatch,donor,
       hash:videoHash,index:videoIndex,referenceIndex,duration:currentState.duration,expires:Date.now()+600_000});
   }
   if((webKey||videoHash&&Number.isInteger(videoIndex))&&generation===playGeneration){
     const donor=match.donor||candidates.find(candidate=>candidate.infoHash?candidate.infoHash===match.hash:candidate.url===match.url);
     if(donor?.kind==='torrent'&&/^https?:/i.test(match.url)){
       const file=Number(new URL(match.url).searchParams.get('index'));
       const {url:unused,donor:sourceDetails,...metadata}=match;
       audioResume.put(savedKey,{videoHash,videoIndex,webKey,referenceIndex,duration:currentState.duration,match:metadata,
         donor:{...donor,...(donor.kind==='torrent'&&file>0?{fileIdx:file-1}:{})}});
     }
   }
   const title=require('./track-language.cjs').trackLabel(match.language);
   const hash=match.hash;
   if(hash){
     if(recentAudioDonors.size>=80)recentAudioDonors.delete(recentAudioDonors.keys().next().value);
     const key=(context.position.episode?'tv:':'movie:')+context.mediaId+':'+language;
     recentAudioDonors.set(key,hash);
     audioResume.put(key,{hash,edition:match.donor?.edition,delay:match.delay,rate:match.rate||1});
   }
   const httpDonor=context.donorLeases?.get(match.url);
   if(httpDonor)healthStore()?.metric(httpDonor.source.http?.providerId,"audio",{format:httpDonor.format,ms:performance.now()-started});
   const transport=httpDonor||match.donor?.kind&&match.donor.kind!=='torrent'?'http':match.hash?'p2p':undefined;
   logStreamSync('audio-attached',{generation,origin:httpDonor?.source.http?.providerId,transport,languages:[match.language],delay:match.delay,rate:match.rate,cached:reused,ms:Math.round(performance.now()-started)});
   status(title+' disponible');
   return {added:true,id:selected.id,language:match.language,transport};
 } catch(error){
   logStreamSync('audio-search-ended',{generation,language,stage,reason:job.signal.aborted?'cancelled':signal.aborted?'timeout':'failed',ms:Math.round(performance.now()-started)});
   if(job.signal.aborted){status(undefined);return {added:false};}
   if(signal.aborted)throw new Error('La otra fuente tardó demasiado en entregar el audio.');
   throw error;
 }finally{
   job.addSources?.([]);
   clearTimeout(discoveryTimer);
   for(const [url,lease] of context.donorLeases||[]){
     if(!lease.fragments)continue;
     lease.release();
     context.donorLeases.delete(url);
     const key=donorFileKey(lease.source);
     if(context.donorUrls.get(key)===url)context.donorUrls.delete(key);
   }
   if(alternateAudioJob===job)alternateAudioJob=undefined;
 }
});

ipcMain.handle('player:audio-source-batch',(event,{generation,language,sources}={})=>{
 trusted(event);
 if(generation===playGeneration&&generation===alternateAudioJob?.generation&&language===alternateAudioJob.language&&Array.isArray(sources))
   alternateAudioJob.addSources?.(sources);
});

function sameDonorUrl(left,right){
 if(left===right)return true;
 try{
   const b=new URL(right);
   if(b.protocol==='file:')return path.normalize(require('node:url').fileURLToPath(b)).toLowerCase()===path.normalize(left).toLowerCase();
   const a=new URL(left);
   if(!['127.0.0.1','localhost','[::1]'].includes(b.hostname)||b.pathname!=='/stream')return false;
   return a.origin===b.origin&&a.pathname===b.pathname&&a.searchParams.get('link')===b.searchParams.get('link')&&
     a.searchParams.get('index')===b.searchParams.get('index')&&a.searchParams.get('multiversoAudio')===b.searchParams.get('multiversoAudio');
 }catch{return false;}
}

function normalizeAudio(match,duration,signal){
   return require('./normalized-audio.cjs').normalize(match,{ffmpeg:path.join(ROOT,'vendor','ffmpeg','ffmpeg.exe'),directory:path.join(DATA,'normalized-audio'),signal,duration});
}

async function attachAudio(match,language,generation,player,signal){
   if(generation!==playGeneration||player!==mpv)throw new Error('El vídeo cambió.');
   const title=require('./track-language.cjs').trackLabel(match.language);
   const donorUrl=new URL(match.url);
   // Do not mutate signed HTTP URLs. The local torrent transport accepts this marker.
   if(['127.0.0.1','localhost','[::1]'].includes(donorUrl.hostname)&&donorUrl.pathname==='/stream')donorUrl.searchParams.set('multiversoAudio',language);
   const mediaUrl=donorUrl.href;
   const known=await confirmedCommand(['get_property','track-list']);
   const knownIds=new Set(known.map(track=>track.type+':'+track.id));
   signal.throwIfAborted();
   await confirmedCommand(['audio-add',mediaUrl,'auto',title,match.language],true);
   if(player!==mpv||generation!==playGeneration)throw new Error('El vídeo cambió.');
   const tracks=await confirmedCommand(['get_property','track-list']);
   const imported=tracks.filter(track=>track.external&&sameDonorUrl(track['external-filename'],mediaUrl)&&!knownIds.has(track.type+':'+track.id));
   const audio=imported.filter(track=>track.type==='audio');
   const selected=audio.find(track=>track['ff-index']===match.index)||
     (audio.length===match.audioCount?audio[match.audioOrdinal??(audio.length===1?0:-1)]:undefined);
   for(const track of imported){
     if(track!==selected||signal.aborted)await confirmedCommand([track.type+'-remove',track.id]).catch(()=>{});
   }
   signal.throwIfAborted();
   if(!selected)throw new Error('mpv no pudo identificar la pista verificada.');
   alternateAudioTracks.set(audioPathKey(selected['external-filename'],selected['ff-index']),{
     url:mediaUrl,delay:match.delay,index:match.index,editionRate:match.editionRate,
   });
   if(generation!==playGeneration||player!==mpv)throw new Error('El vídeo cambió.');
   const finalTracks=await confirmedCommand(['get_property','track-list']);
   if(generation===playGeneration)publish({tracks:finalTracks});
   return selected;
}

const textSubtitle=/^(ass|ssa|subrip|srt|webvtt|mov_text|text)$/i;
function subtitleEdition(){
 const hash=goStormPlayback?.hash;
 const index=goStormPlayback?.index;
 const httpEdition=alternateAudioContext?.httpEditionKey?.();
 const identity=hash&&Number.isInteger(index)?['torrent',hash,index]:
   httpEdition?['http-verified',httpEdition]:
   currentState.subtitleMovieHash?['hash',currentState.subtitleMovieHash]:null;
 return identity&&[identity,currentState.duration,currentState.videoFps??null];
}
function subtitleReference(tracks,subtitle){
 const {trackLanguage}=require('./track-language.cjs');
 const preferred=tracks.find(track=>track.type==='audio'&&track.selected&&!track.external&&Number.isInteger(track['ff-index']));
 const audio=preferred||tracks.find(track=>track.type==='audio'&&!track.external&&track.default&&Number.isInteger(track['ff-index']))||
   tracks.find(track=>track.type==='audio'&&!track.external&&Number.isInteger(track['ff-index']));
 const language=trackLanguage(audio?.lang,audio?.title);
 const guide=language!=='und'&&tracks.find(track=>track.type==='sub'&&track.id!==subtitle?.id&&!track.external&&
   !track.forced&&!track['hearing-impaired']&&textSubtitle.test(track.codec||'')&&Number.isInteger(track['ff-index'])&&
   trackLanguage(track.lang,track.title)===language);
 const singleAudio=tracks.filter(track=>track.type==='audio'&&!track.external).length===1;
 return {audioIndex:audio?.['ff-index']??(singleAudio?'a:0':undefined),referenceSubtitleIndex:guide?guide['ff-index']:undefined};
}
function subtitleSyncOptions(tracks,subtitle,generation,signal){
 const audio=tracks.find(track=>track.type==='audio'&&track.selected);
 const donor=alternateAudioTracks.get(audioPathKey(audio?.['external-filename'],audio?.['ff-index']));
 const reference=subtitleReference(tracks,subtitle);
 const referenceTrack=tracks.find(track=>track.type==='audio'&&!track.external&&(
   Number.isInteger(reference.audioIndex)?track['ff-index']===reference.audioIndex:reference.audioIndex==='a:0'));
 const {trackLanguage}=require('./track-language.cjs');
 const language=trackLanguage(referenceTrack?.lang,referenceTrack?.title).split('-')[0];
 const subtitleLanguage=trackLanguage(subtitle?.lang,subtitle?.title).split('-')[0];
 const executable=path.join(ROOT,'vendor','whisper','whisper-cli.exe');
 const model=path.join(ROOT,'vendor','whisper','ggml-tiny-q5_1.bin');
 const speech=referenceTrack&&language===subtitleLanguage&&/^[a-z]{2}$/.test(language)&&
   canPreload(generation,true,22)&&fs.existsSync(executable)&&fs.existsSync(model)?{language,executable,model}:undefined;
 return {ffmpeg:path.join(ROOT,'vendor','ffmpeg','ffmpeg.exe'),url:playbackUrl,duration:currentState.duration,
   videoFps:currentState.videoFps,signal,store:verificationStore(generation),edition:subtitleEdition(),
   subtitleIndex:subtitle?.['ff-index'],audioRate:donor?.editionRate,
   ...reference,speech};
}
function safeSubtitleVariant(item){
 if(typeof item?.text!=='string'||item.text.length>3_000_000)return null;
 const language=typeof item.language==='string'&&item.language.length<15?item.language:'und';
 const title=typeof item.title==='string'?item.title.slice(0,180):'';
 return {text:item.text,language,title,fps:Number(item.fps)||undefined,hashMatch:item.hashMatch===true};
}

ipcMain.handle('player:subtitle-pin',(event,generation,pinned=true)=>{
 trusted(event);
 if(generation!==playGeneration)return;
 subtitlePinned=pinned!==false;
 if(!subtitlePinned)return;
 if(alternateSubtitleJob?.automatic)alternateSubtitleJob.abort();
 subtitleSyncJob?.abort();
});
ipcMain.handle('player:subtitle-variants',(event,{generation,items}={})=>{
 trusted(event);
 if(generation!==playGeneration||!Array.isArray(items))return;
 for(const variant of items.slice(0,2).map(safeSubtitleVariant).filter(Boolean)){
   const language=require('./track-language.cjs').trackLanguage(variant.language);
   if(!subtitleVariants.has(language)&&subtitleVariants.size<8)subtitleVariants.set(language,[]);
   const list=subtitleVariants.get(language);
   if(list&&list.length<2&&!list.some(item=>item.text===variant.text))list.push(variant);
 }
});

ipcMain.handle('player:subtitle-sync-stop',(event,generation)=>{
 trusted(event);
 if(generation===playGeneration)subtitleSyncJob?.abort('user');
});

ipcMain.handle('player:subtitle-sync-enabled',(event,enabled)=>{
 trusted(event);
 autoSubtitleCapture=enabled===true;
 updateSubtitleAudioBuffer();
});
ipcMain.handle('player:subtitle-sync',async(event,{generation,automatic=false}={})=>{
 trusted(event);
 if(generation!==playGeneration||currentState.phase!=='playing'||!playbackUrl||!socket)
   throw new Error('Reproduce el vídeo antes de sincronizar.');
 if(automatic&&subtitleDelayOwner==='manual')return {status:'manual'};
 if(subtitleSyncJob||alternateAudioJob||alternateSubtitleJob)return {status:'retry',reason:'busy'};
 if(currentState.seeking)return {status:'retry',reason:'playback'};
 if(Math.abs((currentState.speed||1)-1)>.001)return {status:'uncertain',reason:'playback-speed'};
 const tracks=currentState.tracks||[];
 const subtitle=tracks.find(track=>track.type==='sub'&&track.selected);
 const audioTrack=tracks.find(track=>track.type==='audio'&&track.selected);
 const audio=audioTrack?.id;
 const key=subtitlePathKey(subtitle?.['external-filename']);
 if(alignedSubtitleFiles.has(key))return {status:'aligned'};
 const external=subtitleFiles.get(key);
 if(!subtitle||(!external&&(!textSubtitle.test(subtitle.codec||'')||subtitle.external||!Number.isInteger(subtitle['ff-index']))))
   return {status:'unsupported'};
 const job=new AbortController();
 const options=subtitleSyncOptions(tracks,subtitle,generation,AbortSignal.any([job.signal,AbortSignal.timeout(35000)]));
 if(!(options.duration>0))return {status:'retry',reason:'metadata'};
 subtitleSyncJob=job;
 const began=performance.now();
 const previousDelay=currentState.subDelay||0;
 const seekRevision=currentState.subtitleSeekRevision;
 const audioDelay=currentState.audioDelay||0;
 const matchingTracks=[generation,subtitle.id,audio,audioDelay].join(':');
 const correctionKey=[matchingTracks,seekRevision,previousDelay].join(':');
 const evidenceKey=[matchingTracks,seekRevision].join(':');
 if(subtitleDialogue?.key!==evidenceKey){
   subtitleDialogue={key:evidenceKey,collect:require('./subtitle-progress.cjs').collectDialogue()};
 }
 const collectDialogue=subtitleDialogue.collect;
 const samePlayback=()=>generation===playGeneration&&currentState.phase==='playing'&&
   currentState.subtitleSeekRevision===seekRevision&&(currentState.audioDelay||0)===audioDelay&&
   selectedSubtitleId(currentState.tracks)===subtitle.id&&(currentState.subDelay||0)===previousDelay&&
   (currentState.tracks||[]).find(track=>track.type==='audio'&&track.selected)?.id===audio;
 let usesGuide=false;
 const stable=()=>samePlayback()&&!currentState.seeking&&!job.signal.aborted;
 const current=()=>stable()&&(usesGuide||!currentState.buffering);
 let stalledSince;
 const guard=setInterval(()=>{
   if(!samePlayback()){job.abort();return;}
   if(!usesGuide&&(currentState.buffering||currentState.seeking)){
     stalledSince??=performance.now();
     if(performance.now()-stalledSince>=1750)job.abort('playback');
   }else stalledSince=undefined;
 },250);
 let result,captureMode;
 let captureMs=0,analysisMs=0;
 try{
   const {trackLanguage}=require('./track-language.cjs');
   const audioLanguage=trackLanguage(audioTrack?.lang,audioTrack?.title);
   const {alignPlayback,alignSubtitleGuide,listenForMatch,playbackHint,sampleNearPosition}=require('./subtitle-sync.cjs');
   const hint=audioTrack?.external?undefined:playbackHint({...options,text:external?.text,audioIndex:audioTrack?.['ff-index']});
   const alternatives=external?.automatic&&!subtitlePinned?
     (subtitleVariants.get(trackLanguage(external.language))||[]).filter(item=>item.text!==external.text):[];
   const audible=()=>current()&&!currentState.paused&&!currentState.muted&&currentState.volume>0&&Math.abs((currentState.speed||1)-1)<.001;
   const readPosition=()=>confirmedCommand(['get_property','time-pos']);
   const capture=async earliestEnd=>{
     const beganCapture=performance.now();
     const captureGuard=setInterval(()=>{if(!audible())job.abort('playback');},100);
     try{
       updateSubtitleAudioBuffer();
       const useSourceAudio=earliestEnd===undefined&&!audioTrack?.external&&Math.abs(currentState.audioDelay||0)<.04;
       if(useSourceAudio){
         const compressed=alternateAudioContext?.bufferedSubtitleAudio?.(currentState.time,audioLanguage);
         if(compressed){
           const buffered=await require('./hls-subtitle-buffer.cjs').decodeAudioBuffer(compressed,options.ffmpeg,options.signal);
           if(buffered&&audible())return buffered;
         }
       }
       // Fall back to the selected audio already captured by mpv.
       if(earliestEnd===undefined&&subtitleAudioBuffer?.availableSeconds>=8){
         const live=await subtitleAudioBuffer.take(readPosition,options.signal,8);
         if(audible()&&Math.abs(currentState.time-live.start-live.length)<=1.5)return live;
       }
       if(useSourceAudio){
         // Reuse the seekable edition around the playhead while the live buffer
         // fills, with a short deadline and only when the active audio is internal.
         if(Number.isInteger(audioTrack?.['ff-index'])&&(currentState.cachedSeconds>=7||alternateAudioContext?.httpSeekable)){
           const near=await sampleNearPosition({...options,audioIndex:audioTrack['ff-index'],position:await readPosition()});
           if(near&&audible())return near;
         }
       }
       if(earliestEnd!==undefined){
         earliestEnd??=currentState.time+3;
         const until=performance.now()+5200;
         while(currentState.time<earliestEnd&&performance.now()<until)
           await require('node:timers/promises').setTimeout(180,undefined,{signal:options.signal});
         if(currentState.time<earliestEnd||!subtitleAudioBuffer||subtitleAudioBuffer.closed)return null;
       }
       if(!subtitleAudioBuffer||subtitleAudioBuffer.closed){
         if(earliestEnd!==undefined)return null;
         throw Object.assign(new Error('Captura de audio incompleta.'),{reason:'audio-capture'});
       }
       const sample=await subtitleAudioBuffer.take(readPosition,options.signal,earliestEnd===undefined?10:13);
       if(!audible()||Math.abs(currentState.time-sample.start-sample.length)>1.5){
         job.abort('playback');job.signal.throwIfAborted();
       }
       return sample;
     }catch(error){
       if(!current()||job.signal.aborted)throw error;
       if(earliestEnd!==undefined)return null;
       throw Object.assign(new Error('Captura de audio incompleta.'),{reason:'audio-capture'});
     }finally{captureMs+=performance.now()-beganCapture;clearInterval(captureGuard);}
   };
   let sample;
   const language=audioLanguage.split('-')[0];
   const executable=path.join(ROOT,'vendor','whisper','whisper-cli.exe');
   const model=path.join(ROOT,'vendor','whisper','ggml-tiny-q5_1.bin');
   let transcript;
   const transcribePlayback=({start,pcm})=>transcript??=require('./speech-sync.cjs').recognizePlayback({
     start,pcm,language,executable,model,signal:AbortSignal.any([options.signal,AbortSignal.timeout(7000)]),
   }).catch(()=>[]);
   const analyze=(parameters,track=subtitle)=>{
     const beganAnalysis=performance.now();
     const captionsLanguage=trackLanguage(track?.lang||track?.language,track?.title).split('-')[0];
     return alignPlayback({...parameters,
       enginesVendor:path.join(ROOT,'vendor'),threadedVoice:true,preferFast:true,
       collectDialogue:track===subtitle?(...args)=>stable()?collectDialogue(...args):undefined:undefined,
       recentDelay:track===subtitle?
         subtitleDelayOwner==='automatic'&&subtitleDelayTracks===subtitle.id&&
         Math.abs((currentState.subSpeed||1)-1)<.001?previousDelay:hint?.delay
         :undefined,
       transcribePlayback:language===captionsLanguage&&/^[a-z]{2}$/.test(language)&&fs.existsSync(model)&&fs.existsSync(executable)?transcribePlayback:undefined,
     },sample).finally(()=>{analysisMs+=performance.now()-beganAnalysis;});
   };
   const pending=pendingSubtitleCorrection;
   if(automatic&&pending?.key===correctionKey&&Math.abs(currentState.time-pending.time)<18){
     result=pending.result;
     captureMode='verified-local';
     usesGuide=pending.usesGuide;
   }
   const matchBufferedGuide=async()=>{
     if(!external||subtitleGuideId===undefined||!stable())return;
     const guideId=subtitleGuideId;
     const beganGuide=performance.now();
     const guide=await confirmedCommand(['get_property','secondary-sub-lines']).catch(()=>null);
     if(stable()&&subtitleGuideId===guideId&&Array.isArray(guide)){
       const match=alignSubtitleGuide(external.text,guide,currentState.time);
       if(match){usesGuide=true;captureMode='embedded-guide';result=match;}
     }
     analysisMs+=performance.now()-beganGuide;
   };
   if(!result)await matchBufferedGuide();
   if(!result&&currentState.buffering){result={status:'retry',reason:'playback-interrupted'};return {status:'retry',reason:'playback'};}
   if(!result&&(currentState.paused||currentState.muted||!currentState.volume))return {status:'resume'};
   if(!result)({sample,result}=await listenForMatch({
     capture:end=>capture(end===null?currentState.time+3:end),relisten:!automatic&&!alternatives.length,signal:options.signal,retryAdvance:3,
     onPhase:subtitleSyncPhase=>{if(generation===playGeneration)publish({subtitleSyncPhase});},
     analyze:async currentSample=>{
       sample=currentSample;
       captureMode=sample.decoded?"near-playhead":sample.buffered?"hls-buffer":"live-audio";
       transcript=undefined;
       const embedded=!external&&previousDelay===0&&(currentState.subSpeed||1)===1?
         await confirmedCommand(['get_property','sub-lines']).catch(()=>null):null;
       return analyze({...options,text:external?.text,subtitleFps:external?.fps,embedded});
     },
   }));
   if(result.status==='uncertain')await matchBufferedGuide();
   if(!current())return {status:'retry'};
   if(sample&&result.status!=='uncertain'&&captureMode!=='verified-local'){
     const previous=subtitleAlignmentHistory?.key===matchingTracks?subtitleAlignmentHistory.value:undefined;
     const value=require('./subtitle-progress.cjs').recordAlignment(previous,result,sample);
     if(value){
       subtitleAlignmentHistory={key:matchingTracks,value};
       result={...result,confidenceState:value.confidenceState,regions:value.regions.length};
       if(value.confidenceState==='edition-mismatch'&&!value.confirmedSegment){
         result={...result,status:'uncertain',reason:'edition-mismatch'};
       }
     }
   }
   hint?.remember(result);
   if(sample&&result.status==='uncertain'&&alternatives.length&&!subtitlePinned){
     let best;
     for(const variant of alternatives){
       const alignment=await analyze({...options,text:variant.text,subtitleFps:variant.fps},variant);
       if(alignment.status==='uncertain'||alignment.integrity<result.integrity*.72)continue;
       const score=alignment.confidence+(variant.hashMatch?.025:0);
       if(!best||score>best.score)best={variant,alignment,score};
     }
     if(best){
       if(!current()||subtitlePinned)return {status:'retry'};
       if(automatic&&(await confirmedCommand(['get_property','sub-text']).catch(()=>''))?.trim())return {status:'deferred'};
       if(!current()||subtitlePinned)return {status:'retry'};
       clearInterval(guard);
       await subtitleReset;
       if(!current()||subtitlePinned)return {status:'retry'};
       const {variant,alignment}=best;
       const text=require('./alternate-subtitles.cjs').transform(variant.text,alignment.scale,alignment.delay);
       if(subtitleDelayOwner==='automatic'&&subtitleDelayTracks===subtitle.id){
         subtitleDelayOwner=undefined;
         subtitleDelayTracks=undefined;
         await confirmedCommand(['set_property','sub-speed',1]);
         if(generation!==playGeneration||subtitlePinned)return {status:'retry'};
         await confirmedCommand(['set_property','sub-delay',0]);
       }
       if(generation!==playGeneration||subtitlePinned||job.signal.aborted)return {status:'retry'};
       await addSubtitle({generation,text,language:variant.language,title:variant.title,aligned:alignment.scope!=='current-fragment'},true);
       result=alignment;
       return {status:'replaced',offset:alignment.delay,scale:alignment.scale,scope:alignment.scope,confidence:alignment.confidence};
     }
   }
   if(automatic&&result.status==='uncertain'&&!subtitlePinned){
     const {trackLanguage}=require('./track-language.cjs');
     const language=trackLanguage(subtitle.lang,subtitle.title);
     const alternate=language!=='und'&&tracks.find(track=>track.type==='sub'&&!track.external&&track.id!==subtitle.id&&
       !track.forced&&!track['hearing-impaired']&&textSubtitle.test(track.codec||'')&&Number.isInteger(track['ff-index'])&&
       trackLanguage(track.lang,track.title)===language);
     if(alternate){
       const alignment=await analyze({...options,subtitleIndex:alternate['ff-index'],referenceSubtitleIndex:undefined},alternate);
       if(!current()||subtitlePinned)return {status:'retry'};
       if(alignment.status!=='uncertain'&&alignment.integrity>=result.integrity*.72){
         if((await confirmedCommand(['get_property','sub-text']).catch(()=>''))?.trim())return {status:'deferred'};
         if(!current()||subtitlePinned)return {status:'retry'};
         clearInterval(guard);
         await confirmedCommand(['set_property','sid',alternate.id]);
         await subtitleReset;
         const sid=await confirmedCommand(['get_property','sid']);
         if(generation!==playGeneration||currentState.subtitleSeekRevision!==seekRevision||
           subtitlePinned||job.signal.aborted||sid!==alternate.id||
           (currentState.tracks||[]).find(track=>track.type==='audio'&&track.selected)?.id!==audio)return {status:'retry'};
         subtitleDelayOwner='automatic';
         subtitleDelayTracks=alternate.id;
         await Promise.all([
           confirmedCommand(['set_property','sub-speed',alignment.scale]),
           confirmedCommand(['set_property','sub-delay',alignment.delay]),
         ]);
         if(!audioTrack?.external)playbackHint({...options,audioIndex:audioTrack?.['ff-index'],subtitleIndex:alternate['ff-index']})?.remember(alignment);
         result=alignment;
         return {status:'selected',offset:alignment.delay,scale:alignment.scale,scope:alignment.scope};
       }
     }
   }
   if(!current())return {status:'retry'};
   if(result.status==='uncertain')return {status:result.reason==='missing-samples'?'unavailable':'uncertain',reason:result.reason,
     confidenceState:result.confidenceState||'insufficient-evidence'};
   if(Math.abs(result.delay-previousDelay)<.05&&Math.abs(result.scale-(currentState.subSpeed||1))<.0001)
     return {status:'aligned',scope:result.scope,confidenceState:result.confidenceState};
   if(automatic&&subtitleDelayOwner==='manual')return {status:'manual'};
   if(automatic&&(await confirmedCommand(['get_property','sub-text']).catch(()=>''))?.trim()){
     if(current()&&captureMode!=='verified-local')pendingSubtitleCorrection={key:correctionKey,time:currentState.time,result,usesGuide};
     return {status:'deferred'};
   }
   pendingSubtitleCorrection=undefined;
   await subtitleReset;
   if(!current())return {status:'retry'};
   clearInterval(guard);
   subtitleDelayOwner='automatic';
   subtitleDelayTracks=subtitle.id;
   await Promise.all([
     confirmedCommand(['set_property','sub-speed',result.scale]),
     confirmedCommand(['set_property','sub-delay',result.delay]),
   ]);
   return {status:'applied',offset:result.delay,scale:result.scale,confidence:result.confidence,scope:result.scope,
     confidenceState:result.confidenceState};
 }catch(error){
   if(!samePlayback()||job.signal.aborted&&job.signal.reason!=='playback'){
     result??={status:'cancelled',reason:job.signal.reason==='user'?'user-cancelled':'track-or-position-changed'};
     return {status:'cancelled'};
   }
   if(job.signal.reason==='playback'){
     result??={status:'retry',reason:'playback-interrupted'};
     return {status:'retry',reason:'playback'};
   }
   if(error?.reason==='audio-capture'){
     result={status:'unavailable',reason:'audio-capture'};
     return result;
   }
   if(/timed out|timeout|i\/o error|temporarily unavailable|partial file/i.test(String(error?.message||'')))
     return result={status:'unavailable',reason:'alignment-timeout'};
   if(automatic)return result={status:'uncertain',reason:'analysis-failed'};
   throw error;
 }finally{
   clearInterval(guard);
   if(subtitleSyncJob===job){
     subtitleSyncJob=undefined;
     if(!autoSubtitleCapture)clearSubtitleAudioBuffer();
     if(generation===playGeneration)publish({subtitleSyncPhase:null});
   }
   logStreamSync('subtitle-alignment',{generation,ms:Math.round(performance.now()-began),outcome:result?.status,captureMs:Math.round(captureMs),analysisMs:Math.round(analysisMs),
     reason:result?.reason||result?.scope,transport:captureMode,delay:result?.delay,rate:result?.scale,confidence:result?.confidence,
     confidenceState:result?.confidenceState||(result?.status==='uncertain'?'insufficient-evidence':undefined),
     strategy:result?.strategy||result?.evidence?.[0]?.source,candidateGap:result?.candidateGap,
     anchors:result?.evidence?.filter(item=>item.used).length,sampleSeconds:result?.sampleSeconds,nearbyCues:result?.nearbyCues,
     voiceWindows:result?.voiceWindows,matchedCues:result?.matchedCues,regions:result?.regions,cached:result?.cached===true});
 }
});

function needsSpanishSubtitle(){
 const {trackLanguage,matchesTrackLanguage}=require('./track-language.cjs');
 return !subtitlePinned&&!currentState.tracks?.some(track=>track.type==='sub'&&!track.forced&&
   !/\b(forced|signs.only|partial|sample|forzado[s]?)\b/i.test(track.title||'')&&
   matchesTrackLanguage('es',trackLanguage(track.lang,track.title)));
}

async function addSubtitle(subtitle,select=true){
 if(!subtitle||typeof subtitle.text!=='string'||subtitle.text.length>3000000)throw new Error('Subtítulo inválido');
 const {generation}=subtitle;
 const subtitleStarted=performance.now();
 if(generation!==playGeneration||!mpv||!socket)throw new Error('El vídeo cambió. Elige de nuevo el subtítulo.');
 const cleanTitle=String(subtitle.title||'Subtítulo externo').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,180)||'Subtítulo externo';
 const language=/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})?$/i.test(subtitle.language||'')?subtitle.language:'und';
 const dir=path.join(DATA,'subtitles');
 const rendered=require('./subtitle-position.cjs').forMpv(subtitle.text);
 const file=path.join(dir,crypto.randomUUID()+rendered.extension);
 const player=mpv;
 await fs.promises.mkdir(dir,{recursive:true});
 await fs.promises.writeFile(file,rendered.text);
 const remove=()=>{subtitleFiles.delete(subtitlePathKey(file));alignedSubtitleFiles.delete(subtitlePathKey(file));return fs.promises.unlink(file).catch(()=>{});};
 if(generation!==playGeneration||player!==mpv||player.exitCode!==null||player.signalCode!==null){
   await remove();
   throw new Error('El vídeo cambió. Elige de nuevo el subtítulo.');
 }
 player.once('exit',remove);
 try{
   if(subtitle.searchFallback&&!needsSpanishSubtitle()){
     player.removeListener('exit',remove);
     await remove();
     return;
   }
   subtitleFiles.set(subtitlePathKey(file),{text:subtitle.text,automatic:subtitle.automatic===true,language,
     fps:Number(subtitle.fps)||undefined,hashMatch:subtitle.hashMatch===true});
   if(subtitle.aligned)alignedSubtitleFiles.add(subtitlePathKey(file));
   await confirmedCommand(['sub-add',file,select?'select':'auto',cleanTitle,language],true);
   if(select&&generation===playGeneration)await confirmedCommand(['set_property','sub-visibility',true]);
   logStreamSync('subtitle-applied',{generation,ms:Math.round(performance.now()-subtitleStarted),languages:[language]});
 }catch(error){
   player.removeListener('exit',remove);
   await remove();
   throw error;
 }
}
ipcMain.handle('player:subtitle',(event,subtitle)=>{
 trusted(event);
 if(subtitle?.generation===playGeneration&&subtitle.select!==false&&subtitle.automatic!==true){
   subtitlePinned=true;
   if(alternateSubtitleJob?.automatic)alternateSubtitleJob.abort();
   subtitleSyncJob?.abort();
 }
 const automatic=subtitle?.automatic===true;
 if(automatic&&!needsSpanishSubtitle())return;
 return addSubtitle(automatic?{...subtitle,searchFallback:true}:subtitle,subtitle?.select!==false);
});


ipcMain.handle('player:alternate-subtitles',async(event,{generation,language,sources,automatic=false}={})=>{
 trusted(event);
 if(generation!==playGeneration||currentState.phase!=='playing'||!validAudioLanguage(language)||!Array.isArray(sources))
   throw new Error('Inicia el episodio antes de buscar subtítulos.');
 if(automatic&&!needsSpanishSubtitle())return {added:false};
 if(!automatic&&alternateSubtitleJob?.automatic){
   alternateSubtitleJob.abort();
   alternateSubtitleJob=undefined;
 }
 if(alternateSubtitleJob||alternateAudioJob)throw new Error('Espera a que termine la búsqueda actual.');
 const tracks=currentState.tracks||[];
 const context=alternateAudioContext,duration=currentState.duration;
 if(!context||!playbackUrl)return {added:false};
 const job=new AbortController();job.automatic=automatic===true;alternateSubtitleJob=job;
 subtitleSyncJob?.abort();
 const signal=AbortSignal.any([job.signal,AbortSignal.timeout(60000)]);
 let client;
 const captions=require('./alternate-subtitles.cjs');
 const tools={ffprobe:path.join(ROOT,'vendor','ffmpeg','ffprobe.exe'),ffmpeg:path.join(ROOT,'vendor','ffmpeg','ffmpeg.exe')};
 const candidates=audioCandidates(sources,context.source.infoHash,24);
 async function verifySubtitle(source,task){
   const url=await resolveTrackDonor(client,context,source,task,false);
   const aligned=await captions.collectAligned({...tools,url,languages:[language],duration,signal:task},
     subtitleSyncOptions(tracks,null,generation,task));
   return aligned&&{...aligned,transport:source.kind==='torrent'?'p2p':'http',origin:source.http?.providerId};
 }
 try{
   client=candidates.some(source=>source.kind==='torrent')?ensureGoStorm().catch(()=>null):null;
   const match=await require('./racing.cjs').firstVerifiedByTransport(candidates,verifySubtitle,{
     signal,budget:60000,operation:"external-subtitles",grace:250,score:item=>item.alignment.confidence});
   signal.throwIfAborted();
   if(!match)return {added:false};
   if(generation!==playGeneration)throw new Error('El episodio cambió.');
   if(automatic&&!needsSpanishSubtitle())return {added:false};
   if(!automatic)subtitlePinned=true;
   await addSubtitle({generation,text:match.text,language:match.language,title:require('./track-language.cjs').trackLabel(match.language),
     aligned:true,automatic,searchFallback:automatic},true);
   logStreamSync('subtitle-donor-attached',{generation,transport:match.transport,origin:match.origin,languages:[match.language]});
   return {added:true,language:match.language,transport:match.transport};
 }catch(error){
   if(automatic&&job.signal.aborted)return {added:false,interrupted:true};
   throw error;
 }finally{
   if(alternateSubtitleJob===job)alternateSubtitleJob=undefined;
 }
});

ipcMain.handle('player:timeline-frame',async(event,generation,seconds)=>{
 trusted(event);
 if(generation!==playGeneration)return;
 thumbnailRequest?.abort();
 if(thumbnailGeneration!==generation){timelineFrames.clear();thumbnailGeneration=generation;}
 if(!Number.isFinite(seconds)||!playbackUrl||currentState.phase!=='playing'||currentState.buffering)return;
 const position=Math.floor(Math.max(0,Math.min(seconds,currentState.duration-.25)));
 if(!Number.isFinite(position))return;
 if(timelineFrames.has(position))return timelineFrames.get(position);
 const run=new AbortController();thumbnailRequest=run;
 const signal=AbortSignal.any([run.signal,AbortSignal.timeout(2500)]);
 try{
   const image=await require('./timeline-preview.cjs').frameAt(
     path.join(ROOT,'vendor','ffmpeg','ffmpeg.exe'),playbackUrl,position,signal);
   if(generation!==playGeneration||signal.aborted||!image)return;
   if(timelineFrames.size>=36)timelineFrames.delete(timelineFrames.keys().next().value);
   timelineFrames.set(position,image);
   return image;
 }catch{return undefined;}
 finally{if(thumbnailRequest===run)thumbnailRequest=undefined;}
});

ipcMain.handle('player:bounds',(e,r)=>{
 trusted(e);
 mainVideoBounds={...r};
 if(pipRestore)syncPipVideo();
 else if(surface)videoSurface().bounds(win,r);
 if(!r.overlay||!controlsWindow)return;
 controlsBounds={x:r.x,y:r.y,width:r.width,height:r.height,videoInput:r.videoInput===true,
   targets:Array.isArray(r.targets)?r.targets.slice(0,10).filter(hit=>hit&&['x','y','width','height'].every(key=>Number.isFinite(hit[key]))):[]};
 if(!controlsBounds.targets.length)controlsDragging=false;
 syncControlsWindow();
});
ipcMain.handle('player:pip-drag',(event,phase)=>{
 trusted(event);
 if(!pipRestore||!pipWindow||pipWindow.isDestroyed())return;
 const point=screen.getCursorScreenPoint();
 if(phase==='start'){
   const {x,y}=pipWindow.getBounds();
   pipDrag={x,y,point};
 }else if(phase==='move'&&pipDrag){
   const x=pipDrag.x+point.x-pipDrag.point.x,y=pipDrag.y+point.y-pipDrag.point.y;
   const bounds=pipWindow.getBounds();
   if(bounds.x===x&&bounds.y===y)return;
   syncControlsWindow({...bounds,x,y});
   pipWindow.setPosition(x,y);
 }else if(phase==='end'){
   pipDrag=null;
 }
});
ipcMain.handle('player:controls-drag',(e,active)=>{
 trusted(e);
 controlsDragging=active===true;
 syncControlsWindow();
});
ipcMain.handle('player:window-drag',(event,phase)=>{
 trusted(event);
 if(phase==='end'){
   playbackWindowDrag=null;
   controlsDragging=false;
   syncControlsWindow();
   return false;
 }
 if(!controlsWindow||!controlsBounds||pipRestore||win.isFullScreen()||win.isMaximized()||win.isMinimized())return false;
 const point=screen.getCursorScreenPoint();
 if(phase==='start'){
   const {x,y}=win.getBounds();
   playbackWindowDrag={x,y,point};
   controlsDragging=true;
   return true;
 }
 if(phase==='move'&&playbackWindowDrag){
   const drag=playbackWindowDrag;
   const bounds=win.getBounds();
   const x=drag.x+point.x-drag.point.x,y=drag.y+point.y-drag.point.y;
   if(x!==bounds.x||y!==bounds.y){
     syncControlsWindow({...bounds,x,y});
     win.setPosition(x,y);
   }
 }
 return Boolean(playbackWindowDrag);
});
ipcMain.handle('window:action',(event,action)=>{
 trusted(event);
 if(action==='close')win.close();
 if(action==='minimize')win.minimize();
 if(action==='maximize'){
   if(win.isMaximized())win.unmaximize();
   else win.maximize();
 }
});
ipcMain.handle('player:state',e=>{trusted(e);return currentState;});
ipcMain.handle('luma:discord:status',event=>{trusted(event);return discordPresence.status();});
ipcMain.handle('luma:discord:enabled',(event,enabled)=>{
 trusted(event);
 if(typeof enabled!=='boolean')throw new TypeError('El ajuste debe ser un booleano.');
 return discordPresence.setEnabled(enabled);
});
ipcMain.handle('luma:discord:section',(event,section)=>{
 trusted(event);
 if(section===null){discordMedia=undefined;discordPresence.setPlayback(null);}
 if(section===null||typeof section==='string')discordPresence.setSection(section);
});

if(!app.requestSingleInstanceLock())app.quit();else{
discordPresence.start();

app.on('second-instance',()=>{if(win){win.restore();win.focus();}});

app.whenReady().then(async()=>{
 const configPath=path.join(DATA,'settings.json');const config=fs.existsSync(configPath)?JSON.parse(fs.readFileSync(configPath,'utf8')):{};

 const envPath=path.join(DATA,'secrets.env');
 const existingInstallation=fs.existsSync(envPath)||fs.existsSync(configPath)||fs.existsSync(path.join(DATA,'data'));
 if(!fs.existsSync(envPath))fs.writeFileSync(envPath,'TMDB_API_KEY=\nOPENSUBTITLES_API_KEY=\nSONARR_URL=\nSONARR_API_KEY=\nSONARR_SUBTITLE_ROOT=\n');

 cacheSettings=config.cache||{};
 const web=path.join(ROOT,app.isPackaged?'web.asar':'web');
 await services.webFiles(web,appLifetime.signal);
 databaseDirectory=config.dataDirectory||databaseDirectory;
 const serverExecutable=app.isPackaged?process.execPath:path.join(ROOT,'runtime','node.exe');
 const server=child(serverExecutable,['--env-file='+envPath,path.join(web,'server.js')],{
   cwd:app.isPackaged?DATA:web,
   stdio:['ignore','pipe','pipe','ipc'],
   env:{...process.env,...(app.isPackaged?{ELECTRON_RUN_AS_NODE:'1',ELECTRON_NO_ASAR:'',LUMA_PACKED_WEB:web}:{}),
     PORT:'3002',HOSTNAME:'127.0.0.1',MULTIVERSO_DATA_DIR:config.dataDirectory||path.join(DATA,'data'),PRISMA_RELAY_CONTROL:relayControl,NEXT_TELEMETRY_DISABLED:'1',LUMA_NUVIO_PLUGINS:'1'},
 });

 server.on('message',message=>{if(message?.streamSync===true)logStreamSync(message.event,message.details);});

win=new BrowserWindow({width:1440,height:920,minWidth:800,minHeight:600,fullscreenable:true,backgroundColor:'#08090d',title:'Luma',
 ...(process.platform==='win32'?{titleBarStyle:'hidden'}:{}),
 icon:app.isPackaged?path.join(ROOT,'branding','luma.ico'):path.join(__dirname,'..','branding','luma.ico'),autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});

 win.on('move',syncControlsWindow);
 win.on('resize',syncControlsWindow);
 win.on('will-move',(_,nextBounds)=>{if(!pipRestore)syncControlsWindow(nextBounds);});
 win.on('will-resize',(_,nextBounds)=>{if(!pipRestore)syncControlsWindow(nextBounds);});

 for(const event of ['enter-full-screen','leave-full-screen']){
   win.on(event,()=>{
     const fullscreen=win.isFullScreen();
   logStreamSync('window-fullscreen-changed',{active:fullscreen});
     if(socket&&!socket.destroyed)command(['set_property','panscan',fullscreen?1:0]);
     publish({fullscreen});
   });
 }

 const splash=win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(`<!doctype html><html lang="es"><meta charset="utf-8">
 <title>Luma</title><style>
 body{margin:0;display:grid;place-items:center;height:100vh;background:#000}
 body::before{content:"";position:absolute;inset:0 0 auto;height:76px;app-region:drag}
 [role=status]{width:32px;height:32px;border:3px solid #ffffff35;border-top-color:white;border-radius:50%;animation:spin .75s linear infinite}
 @keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){[role=status]{animation:none}}
 </style><body><div role="status" aria-label="Cargando"></div></body></html>`));

 win.webContents.setWindowOpenHandler(({url,frameName})=>{
   if(url==='about:blank'&&/^multiverso-player-controls-[a-f0-9-]{36}$/.test(frameName)&&new URL(win.webContents.getURL()).origin===ORIGIN){
     return {action:'allow',overrideBrowserWindowOptions:{
       parent:win,show:false,frame:false,transparent:true,resizable:false,movable:false,
       skipTaskbar:true,hasShadow:false,fullscreenable:false,backgroundColor:'#00000000',
     }};
   }
   if(/^https?:\/\//.test(url))void shell.openExternal(url);
   return {action:'deny'};
 });
 win.webContents.on('did-create-window',(overlay,details)=>{
   if(!/^multiverso-player-controls-[a-f0-9-]{36}$/.test(details.frameName))return;
   clearInterval(controlsTimer);
   if(controlsWindow&&!controlsWindow.isDestroyed())controlsWindow.destroy();
   controlsWindow=overlay;
   controlsIgnoring=true;
   controlsDragging=false;
   overlay.setIgnoreMouseEvents(true);
   overlay.on('focus',registerPipShortcut);
   overlay.on('blur',releasePipShortcut);
   if(pipRestore&&pipWindow&&!pipWindow.isDestroyed()){
     reparentControls(pipWindow,true);
   }
   overlay.webContents.on('will-navigate',event=>event.preventDefault());
   overlay.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   overlay.on('blur',()=>{controlsDragging=false;});
   controlsTimer=setInterval(syncControlsWindow,25);
   overlay.once('closed',()=>{
     if(controlsWindow!==overlay)return;
     clearInterval(controlsTimer);
     controlsWindow=null;
     controlsBounds=null;
     controlsDragging=false;
     playbackWindowDrag=null;
   });
 });

 win.webContents.on('will-navigate',(e,url)=>{if(new URL(url).origin!==ORIGIN)e.preventDefault();});

 win.webContents.session.setPermissionRequestHandler((wc,permission,callback)=>callback(wc===win.webContents&&wc.getURL().startsWith(ORIGIN+'/')&&['fullscreen','local-network-access'].includes(permission)));

 const webStarted=performance.now();
 await Promise.all([splash,waitFor(ORIGIN+'/api/desktop-ready',server,STARTUP_TIMEOUT,'GET',{
   'X-Prisma-Relay-Control':relayControl,
 },204,35)]);
 logStreamSync('web-ready',{ms:Math.round(performance.now()-webStarted),nextPresent:true});
 const visualStarted=performance.now();
 if(app.isPackaged){
   try{releaseInfo=updates.installedRelease(DATA,existingInstallation);}
   catch(error){logStreamSync('installed-release-store-failed',{code:error.code});}
 }
 updater=updates.startUpdates(win,install=>{
   installOnRestart=install;
   app.quit();
 },logStreamSync);
 await win.loadURL(ORIGIN);
 logStreamSync('web-navigation-ready',{ms:Math.round(performance.now()-visualStarted)});
 const maintenance=setTimeout(()=>{
   if(shutdown)return;
   void require('./normalized-audio.cjs').clean(path.join(DATA,'normalized-audio')).catch(()=>{});
   void trimLegacyEngineCache();
 },15000);
 maintenance.unref();
 scheduleEpisodeCacheTrim();

}).catch(e=>{if(!shutdown){dialog.showErrorBox('No se pudo iniciar Luma.',e.message);app.quit();}});

app.on('window-all-closed',()=>app.quit());

let quitReady=false;
let installOnRestart;
app.on('before-quit',event=>{
 if(quitReady)return;
 event.preventDefault();
 if(shutdown)return;
 shutdown=true;
 discordPresence.close();
 appLifetime.abort();
 playGeneration++;
 stopMpv();
 warmedHttp.clear();
 httpMedia?.close();
 episodeCache?.close();
 if(warmTorrent)clearInterval(warmTorrent.timer);
 const began=performance.now();
 void services.stop(children,AbortSignal.timeout(1400)).finally(async()=>{
   logStreamSync('services-closed',{count:children.size,ms:Math.round(performance.now()-began)});
   httpHealth?.close();
   verificationCache?.close();
   await Promise.race([syncLog.flush().catch(()=>{}),sleep(250)]);
   quitReady=true;
   if(installOnRestart){
     try {
       await installOnRestart();
     } catch {
       await dialog.showMessageBox({
         type:'warning', title:'Actualización de Luma',
         message:'Windows no pudo abrir el instalador.',
         detail:'Luma se volverá a abrir. Puedes reintentar la actualización en Ajustes.',
       });
       app.relaunch();
     }
     app.quit();
   }else app.quit();
 });
});


}


