"use strict";
const {setTimeout:wait}=require("node:timers/promises");
exports.reloadCommand=function reloadCommand(url,{time=0,paused=false,tracks=[]}={}){
 const options={start:String(Number.isFinite(time)&&time>=0?time:0),pause:paused?"yes":"no"};
 for(const [type,option] of [["audio","aid"],["sub","sid"]]){
   const track=tracks.find(item=>item.type===type&&item.selected&&!item.external);
   if(track&&Number.isInteger(track.id))options[option]=String(track.id);
 }
 return ["loadfile",url,"replace",-1,options];
};

exports.reopen=async function reopen(command,playback,state,signal,beforeLoad=()=>{}){
 signal.throwIfAborted();
 await command(["stop"]);
 let idle=false;
 for(let count=0;count<40;count++){
   signal.throwIfAborted();
   if(await command(["get_property","idle-active"])){idle=true;break;}
   await wait(30,undefined,{signal});
 }
 if(!idle)throw new Error("mpv no cerró la conexión anterior");
 await playback.prepareRecovery(signal);
 signal.throwIfAborted();
 beforeLoad();
 return command(exports.reloadCommand(playback.url,state));
};
