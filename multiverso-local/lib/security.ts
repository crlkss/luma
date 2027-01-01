import {providerDiagnostics,webDiagnostic} from "./web-diagnostics";
import {providerTarget} from "./provider-network";
import {readLimitedText} from "./luma/request-body";
export {httpUrl} from "./http-url";
export {privateAddress,allowedProvider} from "./provider-network";
export {localRequest} from "./luma/local-request";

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
    let agent: Awaited<ReturnType<typeof providerTarget>>["agent"]|undefined;
    try{
    const permitted=await providerTarget(current,configuredOrigin);
    const target=permitted.url;agent=permitted.agent;
    signal.throwIfAborted();
    const headers:Record<string,string>={Accept:"application/json"};
    if(browserHeaders&&target.origin===configuredOrigin){
      headers["User-Agent"]="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
      headers.Referer=target.origin+"/";
    }
    const r = await fetch(target.toString(), {
      redirect: "manual",
      dispatcher: agent,
      headers,
      signal,
    } as RequestInit);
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
    const body = await readLimitedText(r,2_000_000);
    try { return JSON.parse(body); }
    catch { throw new Error("El proveedor no devolvió JSON válido"); }
    }catch(error){
      if(context)webDiagnostic("http-failure",{...context,ms:Math.round(performance.now()-started),
        status:error instanceof ProviderHttpError?error.status:undefined,
        reason:signal.aborted?"aborted":error instanceof ProviderHttpError?"http-status":"validation-network-or-json"});
      throw error;
    }finally{await agent?.destroy();}
  }
  throw new Error("No se pudo completar la redirección del proveedor");
}
