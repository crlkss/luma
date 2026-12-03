import { secret } from "@/lib/runtime-env";
import {providerDiagnostics,webDiagnostic} from "./web-diagnostics";


import { isIP } from "node:net";

export {localRequest} from "./luma/local-request";

export function httpUrl(value: string) {
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
    throw new Error("Usa una URL HTTP(S) sin credenciales");
  return u;
}

export function privateAddress(ip: string) {
  return /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|::1$|::$|f[cd]|fe[89ab]|::ffff:)/i.test(
    ip,
  );
}

export async function allowedProvider(value: string, configuredOrigin?:string) {
  const u = httpUrl(value);
  const allowed = (secret("PROVIDER_ALLOWED_HOSTS") || "")
    .split(",")
    .map((s) => s.trim().toLowerCase());
  allowed.push("torrentio.strem.fun", "thepiratebay-plus.strem.fun", "mediafusion.elfhosted.com");
  allowed.push("87d6a6ef6b58-webstreamrmbg.baby-beamup.club", "pigamer37.alwaysdata.net");
  if (u.origin!==configuredOrigin&&!allowed.includes(u.hostname.toLowerCase()))
    throw new Error(`Autoriza ${u.hostname} en PROVIDER_ALLOWED_HOSTS`);
  const addresses = isIP(u.hostname)
    ? [{ address: u.hostname }]
    : await publicAddresses(u.hostname);
  if (!addresses.length || addresses.some((x) => privateAddress(x.address)))
    throw new Error("Los complementos deben usar direcciones públicas");
  return u;
}

export function retryAfter(value:string|null){
 if(!value)return 0;
 const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now();
 return Number.isFinite(ms)?Math.max(0,ms):0;
}
export class ProviderHttpError extends Error {
  constructor(public readonly status:number,message=`Proveedor respondió ${status}`,public readonly retryMs=0){
    super(message);
    this.name="ProviderHttpError";
  }
}

export async function providerJson(url: string, parent?:AbortSignal, configuredOrigin?:string, browserHeaders=false) {
  const signal = parent?AbortSignal.any([parent,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000);
  let current = url;
  for (let hop = 0; hop <= 5; hop++) {
    const started=performance.now();
    const context=providerDiagnostics.getStore();
    try{
    const target = await allowedProvider(current,configuredOrigin);
    signal.throwIfAborted();
    const headers:Record<string,string>={Accept:"application/json"};
    if(browserHeaders&&target.origin===configuredOrigin){
      headers["User-Agent"]="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
      headers.Referer=target.origin+"/";
    }
    const r = await fetch(target.toString(), {
      // Torrentio explicitly requires follow; Edge does not implement error.
      redirect: target.hostname === "torrentio.strem.fun" ? "follow" : "manual",
      headers,
      signal,
    });
    if(context){
      const mime=r.headers.get("content-type")||"";
      webDiagnostic("http-response",{...context,ms:Math.round(performance.now()-started),status:r.status,
        format:mime.includes("json")?"json":mime.includes("html")?"html":"unknown",
        range:r.status===206?"partial":r.headers.get("accept-ranges")==="bytes"?"advertised":"unknown"});
    }
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const location = r.headers.get("location");
      await r.body?.cancel();
      if (!location) throw new Error("El proveedor redirigió sin indicar destino");
      if (hop === 5) throw new Error("El proveedor excedió el límite de redirecciones");
      const next = new URL(location, target);
      if (target.protocol === "https:" && next.protocol !== "https:")
        throw new Error("El proveedor intentó redirigir a una conexión no segura");
      // Validate every destination before making the next network request.
      current = next.toString();
      continue;
    }
    if (!r.ok) {
      await r.body?.cancel();
      if (r.status === 403)
        throw new ProviderHttpError(403,"Acceso rechazado por el proveedor (HTTP 403). Cambiar las redirecciones no resuelve este rechazo; las demás fuentes se consultan de forma independiente.");
      if (r.status === 429)
        throw new ProviderHttpError(429,"Límite de consultas del proveedor (HTTP 429). Inténtalo más tarde.",retryAfter(r.headers.get("retry-after")));
      throw new ProviderHttpError(r.status);
    }
    const body = await r.text();
    if (body.length > 2_000_000) throw new Error("Respuesta demasiado grande");
    try { return JSON.parse(body); }
    catch { throw new Error("El proveedor no devolvió JSON válido"); }
    }catch(error){
      if(context)webDiagnostic("http-failure",{...context,ms:Math.round(performance.now()-started),
        status:error instanceof ProviderHttpError?error.status:undefined,
        reason:signal.aborted?"aborted":error instanceof ProviderHttpError?"http-status":"validation-network-or-json"});
      throw error;
    }
  }
  throw new Error("No se pudo completar la redirección del proveedor");
}

async function publicAddresses(host:string):Promise<{address:string}[]> {
 const responses=await Promise.all(["A","AAAA"].map(async type=>{
 const r=await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {headers:{accept:"application/dns-json"},signal:AbortSignal.timeout(5000)});
 if(!r.ok) throw new Error("No se pudo validar el proveedor");
 const data=await r.json() as {Answer?:{type:number,data:string}[]};
 return (data.Answer||[]).filter(a=>a.type===1||a.type===28).map(a=>({address:a.data}));
 })); return responses.flat();
}
