import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

function fixture(windows=[]){
  const listeners=new Map();const events=[];
  const self={registration:{scope:"https://example.org/luma/",showNotification:async(title,options)=>events.push({title,options})},
    clients:{matchAll:async()=>windows,openWindow:async url=>events.push({url})},addEventListener:(type,callback)=>listeners.set(type,callback)};
  const script=readFileSync(new URL("../service-worker.js",import.meta.url),"utf8").replace("__SHELL_VERSION__",'"test"').replace("__SHELL_FILES__","[]");
  vm.runInNewContext(script,{self,URL});
  async function fire(type,detail){let pending;listeners.get(type)({...detail,waitUntil:promise=>pending=promise});await pending;}
  return {events,fire};
}
test("one silent local notification opens the installed Luma scope",async()=>{
  let focused=false;let message;
  const client={url:"https://example.org/luma/",focus:async()=>{focused=true;},postMessage:value=>{message=value;}};
  const {events,fire}=fixture([client]);
  await fire("message",{data:{type:"luma:playback-return-notification"}});
  assert.equal(events[0].title,"Volver a Luma");assert.equal(events[0].options.silent,true);
  let closed=false;await fire("notificationclick",{notification:{data:events[0].options.data,close:()=>{closed=true;}}});
  assert.ok(focused&&closed);assert.equal(message.type,"luma:playback-return");
});
test("the notification reopens the app home when no client remains",async()=>{
  const {events,fire}=fixture();
  await fire("notificationclick",{notification:{data:{type:"luma:playback-return"},close(){}}});
  assert.equal(events[0].url,"https://example.org/luma/");
});
