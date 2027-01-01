const loopbackHosts=new Set(["localhost","127.0.0.1","[::1]"]);
export function localRequest(req:Request){
 const url=new URL(req.url);
 const host=req.headers.get("host")??url.host;
 if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i.test(host))throw new Error("Acceso disponible solo desde este equipo");
 const requestOrigin=new URL(`${url.protocol}//${host}`);
 if(!loopbackHosts.has(url.hostname)||!loopbackHosts.has(requestOrigin.hostname)||!['http:','https:'].includes(url.protocol))throw new Error("Acceso disponible solo desde este equipo");
 const forwardedHost=req.headers.get("x-forwarded-host");
 if(forwardedHost&&forwardedHost.toLowerCase()!==host.toLowerCase())throw new Error("Origen no permitido");
 const origin=req.headers.get("origin");
 if(origin&&origin!==requestOrigin.origin)throw new Error("Origen no permitido");
 const site=req.headers.get("sec-fetch-site");
 if(site==="cross-site")throw new Error("Petición entre sitios no permitida");
}
