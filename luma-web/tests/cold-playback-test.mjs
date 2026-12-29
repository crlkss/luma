import {createServer} from "node:https";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {readFile,writeFile,mkdir,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve,basename,extname} from "node:path";
import {fileURLToPath} from "node:url";
import {Readable} from "node:stream";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
import {build} from "../../luma-android/node_modules/vite/dist/node/index.js";
import {loadConfig,mediaGateway} from "../media-gateway/server.mjs";

const root=fileURLToPath(new URL("../",import.meta.url)),shared=resolve(root,"../multiverso-local");
const fixture=process.env.LUMA_TEST_MEDIA,output=process.env.LUMA_TEST_OUTPUT;
if(!fixture||!output)throw Error("Set LUMA_TEST_MEDIA and LUMA_TEST_OUTPUT");
const workspace=await mkdtemp(join(tmpdir(),"luma-cold-")),dist=join(workspace,"dist");
const origin="https://127.0.0.1:18474";
const openssl=process.env.LUMA_OPENSSL||"C:/Program Files/Git/usr/bin/openssl.exe";
const key=join(workspace,"key.pem"),cert=join(workspace,"cert.pem");
execFileSync(openssl,["req","-x509","-nodes","-newkey","rsa:2048","-keyout",key,"-out",cert,"-days","1","-subj","/CN=127.0.0.1"],{stdio:"ignore"});
await build({configFile:false,root,base:"/",publicDir:false,esbuild:{jsx:"automatic"},css:{postcss:{plugins:[]}},
  resolve:{alias:{"@":shared,react:join(shared,"node_modules/react"),"react-dom":join(shared,"node_modules/react-dom"),"lucide-react":join(shared,"node_modules/lucide-react")},dedupe:["react","react-dom"]},
  define:{__LUMA_MEDIA_GATEWAY__:JSON.stringify(origin),"process.env.NEXT_PUBLIC_LUMA_GIPHY_KEY":"undefined"},
  build:{target:"safari16",outDir:dist,emptyOutDir:true,rollupOptions:{input:join(root,"tests/playback-cold.html")},commonjsOptions:{include:[/node_modules/,/\.cjs$/]}}});
let upstreamRequests=0,rangeResponses=0;
const config=loadConfig({origins:[origin],workspace,sources:[{name:"Fixture",allProfiles:true,hosts:["media.example.org"],items:{"movie:32":[{url:"https://media.example.org/master.m3u8",mode:"hls"}]}}]});
const gateway=mediaGateway(config,{checkProfile:async()=>true,upstream:async(url,_policy,options)=>{
  assert.equal(new URL(url).hostname,"media.example.org");upstreamRequests++;await wait(40);
  const name=basename(new URL(url).pathname);const bytes=await readFile(join(fixture,name));
  const match=/^bytes=(\d+)-(\d*)$/.exec(options?.range||"");
  const start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),bytes.length-1):bytes.length-1;
  return {url:new URL(url),stream:Readable.from([bytes.subarray(start,end+1)]),status:match?206:200,
    headers:{"content-type":name.endsWith(".m3u8")?"application/vnd.apple.mpegurl":"video/mp4","content-length":String(end-start+1),
      ...(match?{"content-range":`bytes ${start}-${end}/${bytes.length}`}:{})}};
}});
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"};
const server=createServer({key:await readFile(key),cert:await readFile(cert)},async(req,res)=>{
  const url=new URL(req.url,origin);
  if(url.pathname.startsWith("/v1/")||url.pathname==="/health"){
    const writeHead=res.writeHead;res.writeHead=function(code,...args){if(code===206)rangeResponses++;return writeHead.call(this,code,...args);};
    await wait(45);gateway.emit("request",req,res);return;
  }
  if(url.pathname.startsWith("/api/")){res.setHeader("Content-Type","application/json");res.end("{}");return;}
  try{const path=resolve(dist,"."+url.pathname);assert.ok(path.startsWith(dist));const data=await readFile(path);
    await wait(35);res.setHeader("Content-Type",types[extname(path)]||"application/octet-stream");res.end(data);
  }catch{res.writeHead(404);res.end();}
});
await mkdir(output,{recursive:true});server.listen(18474,"127.0.0.1");await once(server,"listening");
const edge=process.env.LUMA_EDGE||"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser=spawn(edge,["--headless","--disable-gpu","--no-first-run","--ignore-certificate-errors","--autoplay-policy=no-user-gesture-required","--remote-debugging-port=18475",`--user-data-dir=${join(workspace,"edge")}`,"about:blank"],{windowsHide:true,stdio:"ignore"});
let ws;
try{
  let targets;for(let i=0;i<100;i++){try{targets=await fetch("http://127.0.0.1:18475/json/list").then(r=>r.json());break;}catch{await wait(80);}}
  ws=new WebSocket(targets.find(t=>t.type==="page").webSocketDebuggerUrl);await once(ws,"open");
  let sequence=0;const pending=new Map();ws.addEventListener("message",event=>{const data=JSON.parse(event.data);if(pending.has(data.id)){pending.get(data.id)(data);pending.delete(data.id);}if(data.method==="Runtime.exceptionThrown")console.error(data.params.exceptionDetails.exception?.description??data.params.exceptionDetails.text);if(data.method==="Network.responseReceived"&&data.params.response.status>=400)console.error(data.params.response.status,data.params.response.url);});
  const cdp=(method,params={})=>new Promise(resolve=>{const id=++sequence;pending.set(id,resolve);ws.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>(await cdp("Runtime.evaluate",{expression,returnByValue:true})).result?.result?.value;
  await cdp("Runtime.enable");await cdp("Network.enable");await cdp("Network.setCacheDisabled",{cacheDisabled:true});
  const results=[];
  for(let trial=1;trial<=3;trial++)for(const mode of ["serial","optimized"]){
    const before=upstreamRequests,ranges=rangeResponses;
    await cdp("Page.navigate",{url:origin+`/tests/playback-cold.html?mode=${mode}&trial=${trial}`});
    for(let i=0;i<100;i++){if(await evaluate("Boolean(window.traceEvents && document.getElementById('start'))"))break;await wait(80);}
    await evaluate("document.getElementById('start').click(); true");
    let events;for(let i=0;i<200;i++){events=await evaluate("window.traceEvents");if(events?.some(e=>e.name==="first_frame"||e.name==="error"))break;await wait(80);}
    if(!events?.some(e=>e.name==="first_frame"))throw Error(JSON.stringify({mode,trial,events,upstreamRequests,rangeResponses,error:await evaluate("({error:window.traceError, text:document.body.innerText, root:document.getElementById('root').innerHTML.slice(0,600),videos:[...document.querySelectorAll('video')].map(v=>({src:v.currentSrc,ready:v.readyState,paused:v.paused,time:v.currentTime,error:v.error?.message}))})")}));
    assert.ok(rangeResponses>ranges,"The browser must use the gateway's validated 206 route");
    results.push({mode,trial,events,upstreamRequests:upstreamRequests-before,rangeResponses:rangeResponses-ranges});
    console.log(JSON.stringify(results.at(-1)));
    await writeFile(join(output,"web-cold-player.json"),JSON.stringify(results,null,2));
  }
  await cdp("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",platform:"iPhone"});
  await cdp("Page.navigate",{url:origin+"/tests/playback-cold.html?mode=optimized&ios=1"});
  for(let i=0;i<100;i++){if(await evaluate("location.search.includes('ios=1') && Boolean(window.traceEvents && document.getElementById('start'))"))break;await wait(80);}
  await evaluate("document.getElementById('start').click(); true");
  let ios;for(let i=0;i<150;i++){ios=await evaluate("({open:document.querySelector('.external-open')?.getAttribute('href'),store:document.querySelector('.external-store')?.getAttribute('href'),video:!!document.querySelector('video')})");if(ios?.open)break;await wait(80);}
  assert.ok(ios?.open?.startsWith("vlc-x-callback://"));assert.equal(ios.video,false);assert.match(ios.store,/apps\.apple\.com/);
  await evaluate("Array.from(document.querySelectorAll('.external-options button')).find(b=>b.textContent==='Infuse').click(); true");
  await wait(100);const infuse=await evaluate("document.querySelector('.external-open')?.getAttribute('href')");assert.ok(infuse?.startsWith("infuse://"));
  await writeFile(join(output,"external-ios-test.json"),JSON.stringify({vlc:true,infuse:true,store:true,embeddedVideo:false},null,2));
}finally{
  ws?.close();browser.kill();server.closeAllConnections();await new Promise(done=>server.close(done));gateway.emit("close");
  await rm(workspace,{recursive:true,force:true,maxRetries:8,retryDelay:250}).catch(()=>{});
}
