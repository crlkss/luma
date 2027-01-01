import {BlockList,isIP} from "node:net";
import {Agent} from "undici";
import {secret} from "@/lib/runtime-env";
import {httpUrl} from "./http-url";
import {readLimitedText} from "./luma/request-body";

const blocked = new BlockList();
for(const [address,prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.88.99.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]] as const) blocked.addSubnet(address,prefix,"ipv4");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::",3,"ipv6");
blocked.addSubnet("2001:db8::",32,"ipv6");
blocked.addSubnet("2002::",16,"ipv6");
blocked.addSubnet("2001::",23,"ipv6");
export function privateAddress(input:string){
 const address=input.replace(/^\[|\]$/g,"");
 const family=isIP(address);
 return family===4?blocked.check(address,"ipv4"):family!==6||!globalV6.check(address,"ipv6")||blocked.check(address,"ipv6");
}

export async function providerTarget(value:string,configuredOrigin?:string){
 const url=httpUrl(value);
 const allowed=(secret("PROVIDER_ALLOWED_HOSTS")||"").split(",").map(host=>host.trim().toLowerCase());
 allowed.push("torrentio.strem.fun","thepiratebay-plus.strem.fun","mediafusion.elfhosted.com","87d6a6ef6b58-webstreamrmbg.baby-beamup.club","pigamer37.alwaysdata.net");
 if(url.origin!==configuredOrigin&&!allowed.includes(url.hostname.toLowerCase()))throw new Error(`Autoriza ${url.hostname} en PROVIDER_ALLOWED_HOSTS`);
 const hostname=url.hostname.replace(/^\[|\]$/g,"");
 const addresses=isIP(hostname)?[{address:hostname}]:await publicAddresses(hostname);
 if(!addresses.length||addresses.some(item=>privateAddress(item.address)))throw new Error("Los complementos deben usar direcciones públicas");
 const resolved=addresses.map(({address})=>({address,family:isIP(address)}));
 const agent=new Agent({connect:{lookup:(_hostname,options,callback)=>{
   const requested=typeof options.family==="number"?options.family:0;
   const candidates=resolved.filter(item=>!requested||item.family===requested);
   if(!candidates.length){callback(new Error("Dirección pública no disponible"),"",0);return;}
   if(options.all)callback(null,candidates);else callback(null,candidates[0].address,candidates[0].family);
 }}});
 return {url,agent};
}

export async function allowedProvider(value:string,configuredOrigin?:string){
 const {url,agent}=await providerTarget(value,configuredOrigin);
 await agent.destroy();return url;
}

async function publicAddresses(host:string):Promise<{address:string}[]> {
 const responses=await Promise.all(["A","AAAA"].map(async type=>{
 const r=await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {headers:{accept:"application/dns-json"},signal:AbortSignal.timeout(5000)});
 if(!r.ok) throw new Error("No se pudo validar el proveedor");
 const data=JSON.parse(await readLimitedText(r,65536)) as {Answer?:{type:number,data:string}[]};
 return (data.Answer||[]).filter(a=>a.type===1||a.type===28).map(a=>({address:a.data}));
 })); return responses.flat();
}
