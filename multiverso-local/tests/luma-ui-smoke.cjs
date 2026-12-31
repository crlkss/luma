const http=require('node:http');
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os"),path=require("node:path");
const {spawn}=require("node:child_process"),{once}=require("node:events"),{createServer}=require("node:net");
const {DatabaseSync}=require("node:sqlite");
const {setTimeout:wait}=require("node:timers/promises");

async function port(){
 const server=createServer().listen(0,"127.0.0.1");
 await once(server,"listening");
 const value=server.address().port;
 await new Promise(resolve=>server.close(resolve));
 return value;
}
async function eventually(fn){
 const until=performance.now()+12000;
 while(performance.now()<until){
  try{const result=await fn();if(result)return result;}catch{}
  await wait(70);
 }
 throw Error("No apareció el estado esperado");
}
async function socialFixture(origin){
 const own={id:"default",name:"Perfil de prueba",loginName:"perfil-prueba",color:"#607de5",cloud:true,locked:true};
 const friend={id:"friend",name:"Amiga de prueba",color:"#39766b",cloud:true,locked:true};
 const media={id:874,type:"tv",title:"Serie de prueba",overview:"Sinopsis",year:2024,rating:7,genres:[]};
 const ownRoom={host:own.id,hostName:own.name,media,playKey:"tv:874:1:2",paused:true};
 const invitation={...ownRoom,host:friend.id,hostName:friend.name,accepted:false};
 let parties=[ownRoom,invitation];
 const proxy=http.createServer(async (request,response)=>{
   const url=new URL(request.url,origin);
   try{
     let body;
     if(url.pathname==="/api/state"){
       const state=await (await fetch(url)).json();
       body={...state,profiles:[own,friend],familyLinked:true};
     }else if(url.pathname==="/api/family"){
       const chunks=[];
       for await(const chunk of request)chunks.push(chunk);
       const {action}=JSON.parse(Buffer.concat(chunks));
       if(action==="party-accept")parties=parties.map(room=>room.host===friend.id?{...room,accepted:true}:room);
       if(action==="party-end")parties=parties.filter(room=>room.host!==own.id);
       if(action==="party-leave")parties=parties.filter(room=>room.host!==friend.id);
       body=action==="share"?{code:"invitacion-local-de-prueba"}:{connected:true,configured:true,profiles:[own,friend],parties};
     }
     if(body){
       response.setHeader("Content-Type","application/json");
       response.end(JSON.stringify(body));return;
     }
     const upstream=http.request(url,{method:request.method,headers:{...request.headers,host:url.host}},up=>{
       response.writeHead(up.statusCode,up.headers);up.pipe(response);
     });
     upstream.on("error",()=>response.destroy());
     request.pipe(upstream);
   }catch{response.writeHead(500).end();}
 }).listen(0,"127.0.0.1");
 await once(proxy,"listening");
 return proxy;
}

async function verifySocial(evaluate,cdp){
 const click=async text=>evaluate(`(()=>{const button=[...document.querySelectorAll("dialog[open] button")].find(item=>item.textContent.trim()===${JSON.stringify(text)});if(!button||button.disabled)return false;button.click();return true;})()`);
 const visible=(selector,text)=>evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`);
 await eventually(()=>evaluate(`(()=>{const entry=document.querySelector('button[aria-label="Ver juntos"]');if(!entry)return false;entry.click();return true;})()`));
 await eventually(()=>visible(".party-card","Episodio 2"));
 const checkPalette=async selectors=>{
   const result=await evaluate(`(()=>{
     const colors=/rgba?\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)/g;
     return ${JSON.stringify(selectors)}.flatMap(selector=>{
       const node=document.querySelector(selector);
       if(!node)return [selector+" missing"];
       const style=getComputedStyle(node);
       const painted=[style.backgroundColor,style.backgroundImage,style.color,style.outlineColor,style.borderColor,style.boxShadow];
       return painted.flatMap(value=>Array.from(value.matchAll(colors),hit=>hit[1]===hit[2]&&hit[2]===hit[3]?[]:[selector+" "+value]).flat());
     });
   })()`);
   assert.deepEqual(result,[]);
 };
 await checkPalette([".social-modal",".social-modal > header button",".party-panel",".party-overview",".party-pill",".party-card",".party-person button"]);
 await eventually(()=>click("Invitar"));
 await eventually(()=>visible(".party-person button","Enviada"));
 await eventually(()=>click("Aceptar invitación"));
 await eventually(()=>visible(".party-panel","Sala aceptada"));
 await eventually(()=>click("Cerrar sala"));
 await eventually(()=>visible(".family-confirm","todo el grupo"));
 await eventually(()=>click("Cancelar"));
 assert.equal(await visible(".party-card","Tu sala"),true);
 await eventually(()=>click("Cerrar sala"));
 await eventually(()=>click("Cerrar sala"));
 await eventually(()=>visible(".family-feedback","Sala cerrada."));
 await eventually(()=>click("Salir de la sala"));
 await eventually(()=>visible(".party-empty","Aún no hay salas"));
 await checkPalette([".party-empty",".party-empty > svg",".party-empty .family-primary"]);
 await eventually(()=>click("Mi grupo"));
 await eventually(()=>visible(".family-roster","Amiga de prueba"));
 await evaluate("document.querySelector('.social-modal > header button').focus()");
 await checkPalette([".social-modal > header button",".family-welcome",".family-connection i",".family-roster",".family-actions .family-primary"]);
 assert.equal(await evaluate("getComputedStyle(document.querySelector('.party-person .profile-avatar')).filter"),"grayscale(1)");
 await eventually(()=>click("Compartir invitación"));
 assert.equal(await eventually(()=>evaluate("document.querySelector('.family-share input')?.value")),"invitacion-local-de-prueba");
 await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
 assert.equal(await eventually(()=>evaluate("getComputedStyle(document.querySelector('.family-share')).animationName")),"none");
 await cdp("Emulation.setDeviceMetricsOverride",{width:420,height:700,deviceScaleFactor:1,mobile:false});
 await eventually(()=>evaluate(`(()=>{const d=document.querySelector('dialog[open]');return d.clientWidth<420&&d.scrollWidth<=d.clientWidth+1;})()`));
 console.log("Grupo y Ver juntos validados con perfiles y salas de prueba.");
}

async function main(){
 const root=path.resolve(process.argv[2]), browser=process.argv[3], expected=process.argv[4]||"luma.";
 const social=process.argv.includes("--social");
 const release=process.argv.includes("--release");
 const releaseManifest=JSON.parse(await fs.readFile(path.join(__dirname,"../lib/luma/generated/release-notes.json"),"utf8"));
 const releaseVersion=releaseManifest.latest;
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),"luma-ui-fixture-"));
 const p=await port(), debug=await port(), origin="http://127.0.0.1:"+p;
 const database=new DatabaseSync(path.join(folder,"multiverso.sqlite"));
 database.exec("CREATE TABLE documents(namespace TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(namespace,id))");
 const add=(ns,id,data)=>database.prepare("INSERT INTO documents VALUES(?,?,?,?)").run(ns,id,JSON.stringify(data),Date.now());
 add("profiles","default",{id:"default",name:"Perfil de prueba",loginName:"perfil-prueba",color:"#607de5"});
 const media = {id:874,type:"tv",title:"Serie de prueba",overview:"Sinopsis de prueba",year:2024,rating:7,genres:[]};
 add("progress:default","tv:874:1:2",{key:"tv:874:1:2",season:1,episode:2,seconds:90,duration:1800,media,updatedAt:new Date().toISOString()});
 add("progress:default","tv:874:1:1",{key:"tv:874:1:1",season:1,episode:1,seconds:1800,duration:1800,media,updatedAt:new Date(Date.now()-86400000).toISOString()});
 add("watchlist:default","tv:874",media);
 add("watchlist:default","tv:874:1:1",{...media,playbackEpisode:{season_number:1,episode_number:1,name:"Episodio antiguo",overview:""}});
 database.close();
 const web=path.join(root,"web");
 const app=spawn(path.join(root,"runtime","node.exe"),[path.join(web,"server.js")],{
  cwd:web,windowsHide:true,stdio:"ignore",env:{...process.env,PORT:String(p),HOSTNAME:"127.0.0.1",MULTIVERSO_DATA_DIR:folder,NEXT_TELEMETRY_DISABLED:"1"}});
 const appDone=once(app,"close");
 let edge,edgeDone,socket,proxy;
 try{
  await eventually(async()=> (await fetch(origin+"/api/status",{signal:AbortSignal.timeout(500)})).ok);
  if(social)proxy=await socialFixture(origin);
  const address=proxy?"http://127.0.0.1:"+proxy.address().port:origin;
  edge=spawn(browser,["--headless=new","--disable-background-networking","--disable-extensions","--no-first-run","--window-size=1440,900",
   "--remote-debugging-port="+debug,"--user-data-dir="+path.join(folder,"edge"),address],{windowsHide:true,stdio:"ignore"});
  edgeDone=once(edge,"close");
  const target=await eventually(async()=> (await (await fetch("http://127.0.0.1:"+debug+"/json/list",{signal:AbortSignal.timeout(500)})).json()).find(tab=>tab.type==="page"&&tab.url.startsWith(address)));
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await once(socket,"open");
  let serial=0;
  const requests=new Map();
  socket.addEventListener("message", event=>{
   const packet=JSON.parse(event.data), callback=requests.get(packet.id);
   if(callback){requests.delete(packet.id);callback(packet);}
  });
  const cdp=(method,params)=>new Promise((resolve,reject)=>{
   const id=++serial;
   const timer=setTimeout(()=>{requests.delete(id);reject(Error(method+" did not complete"));},3000);
   requests.set(id,packet=>{clearTimeout(timer);if(packet.error)reject(Error(packet.error.message));else resolve(packet.result);});
   socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>(await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true})).result.value;
  const mockRelease=()=>evaluate(`(()=>{
    window.multiversoDesktop={releaseInfo:async()=>({version:${JSON.stringify(releaseVersion)},updatedAt:"2026-12-02T12:00:00Z"})};
    window.releaseSoundCount=0;
    window.addEventListener("luma:release-sound",()=>window.releaseSoundCount++);
   })()`);
  await eventually(()=>evaluate(`document.querySelector('.profile-enter[aria-label="Perfil de prueba"]')?.getBoundingClientRect().width>0`));
  if(release){
   await mockRelease();
   assert.equal(await evaluate("!!document.querySelector('.luma-release-notice')"),false);
  }
  await evaluate(`document.querySelector('.profile-enter').click()`);
  await eventually(()=>evaluate(`document.querySelector('.prisma-brand span')?.textContent===${JSON.stringify(expected)}`));
  if(!release){
    await eventually(()=>evaluate("document.querySelector('.luma-release-notice')?.open"));
    await evaluate("document.querySelector('.luma-release-notice button').click()");
    await eventually(()=>evaluate("!document.querySelector('.luma-release-notice')"));
  }
  if(release){
   await eventually(()=>evaluate("document.querySelector('.luma-release-notice')?.open"));
   assert.equal(await evaluate("document.querySelectorAll('.luma-release-notice li').length"),releaseManifest.versions[releaseVersion].length);
   assert.ok(await evaluate(`document.querySelector('.luma-release-notice').textContent.includes(${JSON.stringify(releaseManifest.versions[releaseVersion][0])})`));
   assert.equal(await evaluate("window.releaseSoundCount"),1);
   for(const [width,height] of [[1280,800],[393,765]]){
    await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
    await eventually(()=>evaluate(`(()=>{
     const rect=document.querySelector('.luma-release-notice').getBoundingClientRect();
     return rect.top>=0&&rect.bottom<=innerHeight&&rect.left>=0&&rect.right<=innerWidth;
    })()`));
   }
   await evaluate("document.querySelector('.luma-release-notice button').click()");
   assert.equal(await evaluate("localStorage.getItem('luma:seen-release')"),releaseVersion);
   await eventually(()=>evaluate("!document.querySelector('.luma-release-notice')"));
   await cdp("Page.navigate",{url:address+"/?release-reload=1"});
   await eventually(()=>evaluate("location.search.includes('release-reload=1') && !!document.querySelector('.profile-enter')"));
   await mockRelease();
   await evaluate("document.querySelector('.profile-enter').click()");
   await eventually(()=>evaluate("!!document.querySelector('.prisma-brand')"));
   await wait(650);
   assert.equal(await evaluate("!!document.querySelector('.luma-release-notice')"),false);
   assert.equal(await evaluate("window.releaseSoundCount"),0);
   console.log("Aviso verificado después de entrar, en los dos tamaños y una vez por versión.");
   return;
  }
  if(social){await verifySocial(evaluate,cdp);return;}
  const point=await eventually(()=>evaluate(`(()=>{const card=document.querySelector('.home-continue .continue-card');if(!card)return;card.scrollIntoView({block:"center"});const rect=card.getBoundingClientRect();return {x:rect.left+20,y:rect.top+30};})()`));
  await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",...point});
  await eventually(()=>evaluate(`getComputedStyle(document.querySelector('.continue-actions')).visibility==='visible'`));
  const result=await evaluate(`(async()=>{const intervals=[];let last;for(let i=0;i<24;i++)await new Promise(done=>requestAnimationFrame(time=>{if(last)intervals.push(time-last);last=time;done();}));const y=selector=>document.querySelector(selector).getBoundingClientRect();return {caption:y('.continue-caption small').bottom,actions:y('.continue-actions').top,intervals};})()`);
  assert.ok(result.caption<=result.actions,"episode text intersects actions");
  const clickSelector=selector=>evaluate(`(()=>{const button=document.querySelector(${JSON.stringify(selector)});if(!button)return false;button.click();return true;})()`);
  await eventually(()=>clickSelector('.continue-actions button[title="M\u00e1s informaci\u00f3n"]'));
  await eventually(()=>evaluate('document.querySelector("dialog[open] .detail-play")?.textContent.includes("Continuar viendo")'));
  await eventually(()=>clickSelector('dialog[open] header button[aria-label="Cerrar"]'));
  await eventually(()=>evaluate('!document.querySelector("dialog[open] .detail")'));
  await eventually(()=>clickSelector('button[aria-label="Tu perfil"]'));
  const cover=await eventually(()=>evaluate(`(()=>{const banner=document.querySelector('.profile-hero-banner'),profile=document.querySelector('.luma-profile-page'),nav=document.querySelector('.prisma-nav');if(!banner||!profile||!nav)return null;window.scrollTo(0,0);const padding=parseFloat(getComputedStyle(profile).paddingTop),gap=Math.round(banner.getBoundingClientRect().top-nav.getBoundingClientRect().bottom);return padding===0&&gap<=2?{padding,gap}:null;})()`));
  assert.equal(cover.padding,0,"profile does not reserve navigation twice");
  assert.ok(cover.gap<=2,"profile cover begins directly below navigation");
  await eventually(()=>clickSelector('.luma-profile-settings summary'));
  for(const width of [320,390,1440]){
    await cdp("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
    await cdp("Emulation.setTouchEmulationEnabled",{enabled:width<600,maxTouchPoints:width<600?5:1});
    const menu=await eventually(()=>evaluate(`(()=>{const menu=document.querySelector('.luma-profile-settings-menu');if(!menu)return null;
      const box=menu.getBoundingClientRect();const buttons=[...menu.querySelectorAll('button')];if(!buttons.length||!box.width)return null;
      return {left:box.left,right:box.right,viewport:innerWidth,touch:matchMedia("(pointer:coarse)").matches,rows:buttons.map(button=>{
        const row=button.getBoundingClientRect(),label=button.querySelector('.profile-menu-label'),icon=button.querySelector('svg');
        return {left:row.left,right:row.right,height:row.height,labelLeft:label?.getBoundingClientRect().left,
          labelRight:label?.getBoundingClientRect().right,iconLeft:icon?.getBoundingClientRect().left,iconWidth:icon?.getBoundingClientRect().width};
      })};})()`));
    assert.ok(menu.left>=0&&menu.right<=menu.viewport+1,"profile menu is outside viewport");
    assert.equal(menu.touch,width<600,"touch simulation did not apply");
    for(const row of menu.rows){
      assert.ok(row.left>=menu.left&&row.right<=menu.right&&row.height>=((width<600?52:48)-0.1),"profile action does not fill the accessible row: "+JSON.stringify({width,row,menu}));
      assert.ok(row.iconWidth>=18&&row.labelRight<=row.iconLeft&&row.labelLeft>=row.left,"profile action icon/label layout overlaps");
    }
  }
  await eventually(()=>clickSelector('.luma-profile-tools button[aria-label="Ajustes"]'));
  await eventually(()=>clickSelector('.settings-tabs button[aria-controls="settings-sources"]'));
  await eventually(()=>evaluate('document.querySelector("#settings-sources")?.hidden===false'));
  await eventually(()=>clickSelector('.settings-tabs button[aria-controls="settings-general"]'));
  await eventually(()=>evaluate(`(()=>{const button=[...document.querySelectorAll("#settings-general button")].find(item=>item.textContent.trim()==="Mi biblioteca");if(!button)return false;button.click();return true;})()`));
  await eventually(()=>evaluate('!!document.querySelector("dialog[open] .library-content form")'));
  await eventually(()=>clickSelector('dialog[open][aria-label="Mi biblioteca"] header button[aria-label="Cerrar"]'));
  await eventually(()=>evaluate('!document.querySelector("dialog[open]")'));
  await eventually(()=>clickSelector('.prisma-nav-links button[aria-label="Descargas"]'));
  await eventually(()=>evaluate('document.querySelector(".luma-downloads-page h1")?.textContent==="Descargas"'));
  await eventually(()=>clickSelector('.prisma-nav-links button[aria-label="Mi lista"]'));
  const list=await eventually(()=>evaluate(`(()=>{const cards=[...document.querySelectorAll(".watchlist-card")];if(!cards.length)return null;return {count:cards.length,episode:cards[0].querySelector(".watchlist-meta")?.textContent};})()`));
  assert.equal(list.count,1,"one saved card per series");
  assert.ok(list.episode.includes("T1 · E2"),"the saved card shows the most recent episode");

  await evaluate(`(()=>{const surface=document.createElement("div");surface.id="luma-episode-layout-fixture";surface.className="cinema-player";surface.style.cssText="position:fixed;left:0;top:0;width:560px;height:340px;z-index:10000";surface.innerHTML='<div class="player-menu" style="position:relative;width:520px"><div class="episode-picker-row" data-expanded="false"><button class="episode-picker-item"><span class="episode-picker-number">3</span><span class="episode-picker-copy"><strong>Instinto Béthico</strong></span><progress class="episode-picker-progress" max="100" value="25"></progress><svg width="16" height="16"></svg></button><div class="episode-picker-preview"><div class="episode-picker-clip"><div class="episode-picker-detail"><span class="episode-picker-art"></span><div><p>Sinopsis de prueba.</p></div></div></div></div></div></div>';document.body.append(surface);})()`);
  const episodeMeasure=()=>evaluate(`(()=>{const row=document.querySelector("#luma-episode-layout-fixture .episode-picker-row"),bar=row.querySelector("progress"),title=row.querySelector("strong"),preview=row.querySelector(".episode-picker-preview"),art=row.querySelector(".episode-picker-art");const b=bar.getBoundingClientRect(),r=row.querySelector("button").getBoundingClientRect(),t=title.getBoundingClientRect();return {ratio:b.width/r.width,title:t.width/r.width,preview:preview.getBoundingClientRect().height,art:art.getBoundingClientRect().height};})()`);
  const collapsed=await episodeMeasure();
  assert.ok(collapsed.ratio>.17&&collapsed.ratio<.23&&collapsed.title>.55&&collapsed.preview<2,"collapsed episode geometry");
  await evaluate('document.querySelector("#luma-episode-layout-fixture .episode-picker-row").dataset.expanded="true"');
  await eventually(async()=>{const expanded=await episodeMeasure();return expanded.ratio>.9&&expanded.preview>30&&expanded.art>30;});
  await evaluate('document.querySelector("#luma-episode-layout-fixture").remove()');
  for(const width of [390,1440]){
    await cdp("Emulation.setDeviceMetricsOverride",{width,height:820,deviceScaleFactor:1,mobile:false});
    const layout=await evaluate(`(()=>{const fixture=document.createElement("main");fixture.className="community-page community-thread-page";fixture.style.cssText="position:fixed;inset:0;z-index:10000";fixture.innerHTML='<button class="community-back">← <span>Volver</span></button><article class="community-post"><footer><button class="community-icon"><svg></svg><span class="community-action-count"></span></button><button class="community-icon"><svg></svg><span class="community-action-count">2</span></button></footer></article><article class="community-post community-response">Respuesta</article>';document.body.append(fixture);const buttons=fixture.querySelectorAll("footer button"),before=buttons[1].getBoundingClientRect().x;buttons[0].querySelector("span").textContent="1";const after=buttons[1].getBoundingClientRect().x,back=getComputedStyle(fixture.querySelector(".community-back")),response=getComputedStyle(fixture.querySelector(".community-response"));const result={shift:after-before,padding:parseFloat(back.paddingLeft),line:parseFloat(response.borderLeftWidth)};fixture.remove();return result;})()`);
    assert.deepEqual(layout,{shift:0,padding:15,line:0},"community reply geometry and stable action position");
  }
  await cdp("Emulation.setDeviceMetricsOverride",{width:960,height:600,deviceScaleFactor:1,mobile:false});
  await evaluate('document.documentElement.classList.add("luma-tv")');
  await eventually(()=>clickSelector('nav button[aria-label="Buscar"]'));
  const genreGrid=await eventually(()=>evaluate(`(()=>{
    const grid=document.querySelector(".luma-genre-tiles");
    if(!grid||grid.children.length!==8)return;
    const bounds=grid.getBoundingClientRect();
    const boxes=[...grid.children].map(button=>button.getBoundingClientRect());
    return {rows:[...new Set(boxes.map(box=>box.top))].map(top=>boxes.filter(box=>box.top===top).length),
      fits:boxes.every(box=>box.left>=bounds.left-1&&box.right<=bounds.right+1)};
  })()`));
  assert.deepEqual(genreGrid,{rows:[4,4],fits:true},"TV genres must form two full rows without clipped tiles");
  console.log(JSON.stringify({brand:expected,captionGap:Math.round(result.actions-result.caption),frameIntervals:result.intervals}));
 }finally{
  socket?.close();
  if(proxy){proxy.closeAllConnections();proxy.close();}
  if(edge&&edge.exitCode===null)edge.kill();
  if(app.exitCode===null)app.kill();
  await Promise.allSettled([appDone,edgeDone]);
  await fs.rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:150});
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});


