import {getQuickJS} from "quickjs-emscripten";
import {lookup} from "node:dns/promises";
import {request} from "node:https";
import {BlockList,isIP} from "node:net";
import {readFileSync} from "node:fs";
import {setTimeout as wait} from "node:timers/promises";
import path from "node:path";

const privateNetworks=new BlockList();
for (const [network,length] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],
  ["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.168.0.0",16],
  ["198.18.0.0",15],["224.0.0.0",3],
] as const) privateNetworks.addSubnet(network,length);

export async function publicPluginAddress(url:URL) {
  if(url.protocol!=="https:"||url.username||url.password||url.port||url.hash||isIP(url.hostname)||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname))throw new Error("El plugin necesita un dominio HTTPS público.");
  const addresses=await lookup(url.hostname,{all:true,family:4});
  if(!addresses.length||addresses.some(entry=>privateNetworks.check(entry.address)))
    throw new Error("El dominio del plugin no es público.");
  return addresses[0].address;
}

type PluginResponse = {status:number;url:string;body:string;headers:Record<string,string>};
type PluginRedirects = {mode:"follow"|"manual"|"error";domains:ReadonlySet<string>};
const redirectStatuses=new Set([301,302,303,307,308]);
export function pluginDomains(code:string) {
  return new Set((code.match(/https:\/\/[a-z0-9.-]+/gi)||[]).flatMap(value=>{
    try {return [new URL(value).hostname];} catch {return [];}
  }));
}
export async function publicPluginGet(url:URL, signal:AbortSignal):Promise<PluginResponse> {
  return publicPluginRequest(url,signal,"GET");
}

export async function publicPluginRequest(url:URL, signal:AbortSignal, method:"GET"|"HEAD",
  headers:Record<string,string>={},redirects?:PluginRedirects):Promise<PluginResponse> {
  let target=url;
  for(let hops=0;;hops++){
    const reply=await requestPublicOnce(target,signal,method,headers);
    const location=reply.headers.location;
    delete reply.headers.location;
    if(!redirectStatuses.has(reply.status)||!location||!redirects||redirects.mode==="manual")return reply;
    if(redirects.mode==="error")throw new Error("La consulta recibió una redirección.");
    const next=publicNuvioRedirect(target,location,redirects.domains);
    if(!next||hops>=3)return reply;
    target=next;
  }
}

export function publicNuvioRedirect(from:URL,location:string,domains:ReadonlySet<string>) {
  if(location.length>2400)return;
  try{
    const next=new URL(location,from);
    if(next.protocol!=="https:"||next.username||next.password||next.port||next.hash||
       next.hostname==="raw.githubusercontent.com"||!domains.has(next.hostname)||next.href===from.href||
       [...next.searchParams.keys()].some(key=>/(?:token|signature|credential|policy|session|cookie|auth|password|api.?key|^sig$)/i.test(key)))return;
    return next;
  }catch{return;}
}

async function requestPublicOnce(url:URL,signal:AbortSignal,method:"GET"|"HEAD",
  headers:Record<string,string>):Promise<PluginResponse> {
  const address=await publicPluginAddress(url);
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const pending=request(url,{method,signal,headers,agent:false,lookup:(_host, options,done)=>{
      if(options.all)done(null,[{address,family:4}]);
      else done(null,address,4);
    }},response=>{
      const status=response.statusCode??502;
      const chunks:Buffer[]=[];
      let size=0;
      response.on("data",(chunk:Buffer)=>{
        size+=chunk.length;
        if(size>1_500_000)pending.destroy(new Error("El plugin recibió una respuesta demasiado grande."));
        else chunks.push(chunk);
      });
      response.on("error",reject);
      response.on("end",()=>resolve({status,url:url.href,body:Buffer.concat(chunks).toString("utf8"),
        headers:{"content-type":String(response.headers["content-type"]||""),
          ...(response.headers.location?{location:response.headers.location}:{})}}));
    });
    pending.on("error",reject);
    pending.end();
  });
}

const bootstrap=`(()=>{
globalThis.console = Object.freeze({log(){},warn(){},error(){},debug(){},info(){}});
globalThis.global = globalThis;
const parseUrl = globalThis.__nuvioParseUrl;
const parseParams = globalThis.__nuvioParseParams;
const requestPublic = globalThis.__get;
const scheduleTimer = globalThis.__nuvioScheduleTimer;
const cancelTimer = globalThis.__nuvioCancelTimer;
delete globalThis.__nuvioParseUrl;
delete globalThis.__nuvioParseParams;
delete globalThis.__get;
delete globalThis.__nuvioScheduleTimer;
delete globalThis.__nuvioCancelTimer;
const callbacks = new Map();
globalThis.setTimeout = (callback,delay=0,...args) => {
  if (typeof callback!=="function") throw new TypeError("La tarea necesita una función.");
  const id=scheduleTimer(Number(delay));
  callbacks.set(id,()=>callback(...args));
  return id;
};
globalThis.clearTimeout = id => {
  if(callbacks.delete(id)) cancelTimer(id);
};
globalThis.AbortController = class AbortController {
  #listeners = new Set();
  #aborted = false;
  #reason;
  constructor() {
    const controller=this;
    Object.defineProperty(this,"signal",{value:Object.freeze({
      get aborted() {return controller.#aborted;},
      get reason() {return controller.#reason;},
      throwIfAborted() {if(controller.#aborted)throw controller.#reason;},
      addEventListener(type,listener) {if(type==="abort"&&typeof listener==="function")controller.#listeners.add(listener);},
      removeEventListener(type,listener) {if(type==="abort")controller.#listeners.delete(listener);},
    })});
  }
  abort(reason=Object.assign(new Error("Consulta cancelada."),{name:"AbortError"})) {
    if(this.#aborted)return;
    this.#aborted=true;
    this.#reason=reason;
    const listeners=[...this.#listeners];
    this.#listeners.clear();
    for(const listener of listeners)listener.call(this.signal,{type:"abort",target:this.signal});
  }
};
globalThis.URLSearchParams = class URLSearchParams {
  #pairs;
  constructor(input="") {
    if (typeof input === "string") this.#pairs=JSON.parse(parseParams(input));
    else if (input instanceof URLSearchParams || Array.isArray(input)) {
      this.#pairs=Array.from(input,pair=>{
        if (pair.length!==2) throw new TypeError("Par de consulta inválido.");
        return [String(pair[0]),String(pair[1])];
      });
    } else this.#pairs=Object.entries(input).map(([key,value])=>[key,String(value)]);
  }
  append(key,value) {this.#pairs.push([String(key),String(value)]);}
  delete(key) {this.#pairs=this.#pairs.filter(([name])=>name!==String(key));}
  set(key,value) {
    key=String(key);
    const first=this.#pairs.findIndex(([name])=>name===key);
    if(first<0) this.append(key,value);
    else {
      this.#pairs[first][1]=String(value);
      this.#pairs=this.#pairs.filter(([name],index)=>name!==key||index===first);
    }
  }
  get(key) {return this.#pairs.find(([name])=>name===String(key))?.[1]??null;}
  getAll(key) {return this.#pairs.filter(([name])=>name===String(key)).map(([,value])=>value);}
  has(key) {return this.#pairs.some(([name])=>name===String(key));}
  *entries() {for(const [key,value] of this.#pairs) yield [key,value];}
  [Symbol.iterator]() {return this.entries();}
  toString() {
    const encode=value=>encodeURIComponent(value).replace(/%20/g,"+").replace(/[!'()~]/g,char=>
      "%"+char.charCodeAt(0).toString(16).toUpperCase());
    return this.#pairs.map(([key,value])=>encode(key)+"="+encode(value)).join("&");
  }
};
globalThis.URL = class URL {
  #parts;
  #originalQuery;
  constructor(input,base) {
    const raw = parseUrl(String(input),base===undefined?undefined:String(base));
    if (!raw) throw new TypeError("URL inválida.");
    this.#parts=JSON.parse(raw);
    this.searchParams=new URLSearchParams(this.#parts.search);
    this.#originalQuery=this.searchParams.toString();
  }
  get href() {
    const query=this.searchParams.toString();
    return query===this.#originalQuery?this.#parts.href:
      this.#parts.href.split(/[?#]/,1)[0]+this.search+this.hash;
  }
  get search() {
    const query=this.searchParams.toString();
    return query===this.#originalQuery?this.#parts.search:query?"?"+query:"";
  }
  get hash() {return this.#parts.hash;}
  get origin() {return this.#parts.origin;}
  get pathname() {return this.#parts.pathname;}
  get host() {return this.#parts.host;}
  get hostname() {return this.#parts.hostname;}
  get protocol() {return this.#parts.protocol;}
  get port() {return this.#parts.port;}
  toString() {return this.href;}
};
globalThis.atob = value => {
  const input=String(value).replace(/\\s/g,"").replace(/=+$/,"");
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  if(input.length%4===1||/[^a-zA-Z0-9+/]/.test(input))throw new TypeError("Base64 inválido.");
  let bits=0, byte=0, result="";
  for(const char of input){
    byte=(byte<<6)|alphabet.indexOf(char);
    bits+=6;
    if(bits>=8){
      bits-=8;
      result+=String.fromCharCode((byte>>bits)&255);
    }
  }
  return result;
};
globalThis.fetch = async (url, options={}) => {
  const method=String(options.method || "GET").toUpperCase();
  if (!["GET","HEAD"].includes(method) || options.body != null
      || options.credentials === "include") throw new Error("El plugin solo admite consultas públicas.");
  const entries=Array.isArray(options.headers)?options.headers:Object.entries(options.headers||{});
  if (entries.some(([name])=>/^(?:authorization|cookie|x-api-key|proxy-authorization)$/i.test(String(name)))) {
      throw new Error("El plugin no puede enviar credenciales.");
  }
  const preferences=Object.fromEntries(entries.flatMap(([name,value])=>{
    const key=String(name).toLowerCase();
    return key==="accept"||key==="accept-language"?[[key,String(value)]]:[];
  }));
  const signal=options.signal;
  signal?.throwIfAborted();
  let onAbort;
  let raw;
  try {
    const request=requestPublic(String(url),method,JSON.stringify(preferences),String(options.redirect||"follow"));
    raw=signal?await Promise.race([request,new Promise((_,reject)=>{
      onAbort=()=>reject(signal.reason);
      signal.addEventListener("abort",onAbort);
    })]):await request;
  } finally {
    if(onAbort)signal.removeEventListener("abort",onAbort);
  }
  const response=JSON.parse(raw);
  return {ok:response.status>=200&&response.status<300,status:response.status,url:response.url,
    headers:{get:name=>response.headers[String(name).toLowerCase()]??null},
    text:async()=>response.body,json:async()=>JSON.parse(response.body)};
};
globalThis.module = {exports:{}};
globalThis.exports = module.exports;
const axiosRequest = async (method,address,options={}) => {
  if(options.params){
    const url=new URL(address,options.baseURL);
    for(const [key,value] of new URLSearchParams(options.params))url.searchParams.append(key,value);
    address=url.href;
  }else if(options.baseURL)address=new URL(address,options.baseURL).href;
  const response=await fetch(address,{method,headers:options.headers,signal:options.signal,
    redirect:options.maxRedirects===0?"manual":undefined});
  if (!response.ok) {
    const error=new Error("HTTP "+response.status);
    error.response={status:response.status};
    throw error;
  }
  const text=await response.text();
  const type=response.headers.get("content-type")||"";
  const data=options.responseType==="text"||!type.includes("json")?text:JSON.parse(text);
  return {data,status:response.status};
};
const axiosMethods=(defaults={})=>Object.freeze({
  get:(address,options={})=>axiosRequest("GET",address,{...defaults,...options}),
  head:(address,options={})=>axiosRequest("HEAD",address,{...defaults,...options}),
});
const axios=Object.freeze({...axiosMethods(),create:axiosMethods});
globalThis.require = name => {
  if (name==="axios") return axios;
  if ((name==="cheerio"||name==="cheerio-without-node-native")&&typeof __nuvioHtml!=="undefined") return __nuvioHtml;
  throw new Error("Módulo no disponible.");
};
return id=>{
  const callback=callbacks.get(id);
  callbacks.delete(id);
  if(callback)callback();
};
})();
`;

const htmlImport=/\brequire\s*\(\s*["']cheerio(?:-without-node-native)?["']\s*\)/;
let htmlBundle:string|undefined;

export async function runNuvioPlugin(code:string, args:unknown[], signal:AbortSignal,
  read=publicPluginRequest):Promise<unknown[]> {
  if(code.length>450_000)throw new Error("Plugin demasiado grande.");
  const domains=pluginDomains(code);
  const runtime=(await getQuickJS()).newRuntime();
  runtime.setMemoryLimit(20*1024**2);
  runtime.setMaxStackSize(512*1024);
  let cpuDeadline=performance.now()+220;
  runtime.setInterruptHandler(()=>signal.aborted||performance.now()>cpuDeadline);
  const vm=runtime.newContext();
  const parseUrl=vm.newFunction("parseUrl",(input,base)=>{
    const address=vm.getString(input);
    const origin=vm.typeof(base)==="undefined"?undefined:vm.getString(base);
    if(address.length>16_384||(origin?.length??0)>16_384)return vm.undefined;
    try{
      const {href,search,hash,origin:site,pathname,host,hostname,protocol,port}=new URL(address,origin);
      return vm.newString(JSON.stringify({href,search,hash,origin:site,pathname,host,hostname,protocol,port}));
    }catch{return vm.undefined;}
  });
  const parseParams=vm.newFunction("parseParams",input=>{
    const query=vm.getString(input);
    return vm.newString(JSON.stringify(query.length<=16_384?[...new URLSearchParams(query)]:[]));
  });
  const pending=new Set<Promise<void>>();
  const deferred=new Set<ReturnType<typeof vm.newPromise>>();
  const stopRequests=new AbortController();
  const requestSignal=AbortSignal.any([signal,stopRequests.signal]);
  const timers=new Map<number,number>();
  let nextTimerId=0;
  const scheduleTimer=vm.newFunction("scheduleTimer",delay=>{
    if(timers.size>=16||nextTimerId>=64)throw new Error("Límite de tareas del plugin.");
    const duration=vm.getNumber(delay);
    const id=++nextTimerId;
    timers.set(id,performance.now()+(Number.isFinite(duration)?Math.min(300_000,Math.max(0,duration)):0));
    return vm.newNumber(id);
  });
  const cancelTimer=vm.newFunction("cancelTimer",id=>{timers.delete(vm.getNumber(id));});
  let count=0;
  let closed=false;
  const get=vm.newFunction("publicGet",(address,verb,serializedPreferences,redirectMode)=>{
    const input=vm.getString(address);
    const method=vm.getString(verb);
    const task=vm.newPromise();
    deferred.add(task);
    const settled=(async()=>{
      try {
        if(++count>12||input.length>2400||(method!=="GET"&&method!=="HEAD"))throw new Error("Límite de consultas del plugin.");
        const url=new URL(input);
        if(!domains.has(url.hostname)||url.hostname==="raw.githubusercontent.com"||
          [...url.searchParams.keys()].some(key=>/^(authorization|access_token|session|password|cookie)$/i.test(key)))
          throw new Error("El plugin solo puede consultar sus dominios públicos declarados.");
        const raw=vm.getString(serializedPreferences);
        const preferences:Record<string,string>={};
        if(raw.length<=2048){
          const fields=JSON.parse(raw);
          for(const key of ["accept","accept-language"]){
            const value=fields[key];
            if(typeof value==="string"&&value.length<=512&&/^[\x20-\x7e]+$/.test(value))preferences[key]=value;
          }
        }
        const mode=vm.getString(redirectMode);
        if(mode!=="follow"&&mode!=="manual"&&mode!=="error")throw new Error("Modo de redirección inválido.");
        const result=await read(url,requestSignal,method,preferences,{mode,domains});
        if(!closed)vm.newString(JSON.stringify(result)).consume(value=>task.resolve(value));
      } catch {
        if(!closed)vm.newString("Consulta pública rechazada.").consume(value=>task.reject(value));
      }
    })();
    pending.add(settled);
    void settled.then(()=>{
      pending.delete(settled);
      deferred.delete(task);
      if(!closed)task.dispose();
    });
    return task.handle;
  });
  let dispatchTimer:ReturnType<typeof vm.newNumber>|undefined;
  try {
    vm.setProp(vm.global,"__get",get);
    vm.setProp(vm.global,"__nuvioParseUrl",parseUrl);
    vm.setProp(vm.global,"__nuvioParseParams",parseParams);
    vm.setProp(vm.global,"__nuvioScheduleTimer",scheduleTimer);
    vm.setProp(vm.global,"__nuvioCancelTimer",cancelTimer);
    const dispatch=vm.unwrapResult(vm.evalCode(bootstrap));
    dispatchTimer=dispatch;
    if(htmlImport.test(code)){
      htmlBundle??=readFileSync(path.join(process.env.LUMA_PACKED_WEB||process.cwd(),"lib/luma/generated/nuvio-html.js"),"utf8");
      vm.unwrapResult(vm.evalCode(htmlBundle,"nuvio-html.js")).dispose();
    }
    cpuDeadline=performance.now()+175;
    vm.unwrapResult(vm.evalCode(code,"nuvio-provider.js",{type:"global"})).dispose();
    const input=JSON.stringify(args).replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");
    const result=vm.unwrapResult(vm.evalCode(`
      (()=>{
        const api=module.exports;
        const lookup=typeof api==="function"?api:api.getStreams??api.default?.getStreams??api.default;
        if(typeof lookup!=="function")throw new TypeError("El plugin no declara getStreams.");
        return Promise.resolve(lookup.call(api,...${input})).then(value=>JSON.stringify(value?.streams??value??[]));
      })()
    `));
    try {
      while(true) {
        signal.throwIfAborted();
        cpuDeadline=performance.now()+120;
        const now=performance.now();
        for(const [id,due] of timers){
          if(due>now)continue;
          timers.delete(id);
          vm.newNumber(id).consume(timer=>vm.unwrapResult(vm.callFunction(dispatch,vm.undefined,timer)).dispose());
        }
        const jobs=runtime.executePendingJobs();
        if(jobs.error){jobs.error.dispose();throw new Error("El plugin no pudo responder.");}
        const state=vm.getPromiseState(result);
        if(state.type==="rejected"){state.error.dispose();throw new Error("El plugin rechazó la búsqueda.");}
        if(state.type==="fulfilled"){
          const output=state.value.consume(value=>vm.getString(value));
          if(output.length>250_000)return [];
          const streams=JSON.parse(output);
          return Array.isArray(streams)?streams:[];
        }
        if(!pending.size&&!timers.size)return [];
        const wake=new AbortController();
        const delay=timers.size?Math.max(1,Math.ceil(Math.min(...timers.values())-performance.now())):300_000;
        try{
          await Promise.race([...pending,wait(delay,undefined,{signal:AbortSignal.any([signal,wake.signal])})]);
        }finally{wake.abort();}
      }
    } finally {result.dispose();}
  } finally {
    closed=true;
    stopRequests.abort();
    for(const task of deferred)task.dispose();
    get.dispose();
    parseUrl.dispose();
    parseParams.dispose();
    dispatchTimer?.dispose();
    scheduleTimer.dispose();
    cancelTimer.dispose();
    vm.dispose();
    runtime.dispose();
  }
}
