export const cineHackProviderId="943f5671-9627-433f-87db-1f11b8bb4206";

export function isCineHackManifest(address:string){
  try{return new URL(address).origin==="https://addontb.cinehack.net";}catch{return false;}
}

export function cineHackExternal(stream:{name?:unknown;title?:unknown;description?:unknown;externalUrl?:unknown;url?:unknown}){
  const text=[stream.name,stream.title,stream.description].filter(value=>typeof value==="string").join(" ");
  return /\b(?:solo\s+)?JC\s*Player\b/i.test(text)||
    (typeof stream.externalUrl==="string"&&typeof stream.url!=="string");
}

export function cineHackStreamNotice(external:boolean){
  return external
    ?"Esta ficha incluye enlaces que se abren en el reproductor indicado por CineHack. Puedes elegir aquí las fuentes HTTPS que estén disponibles."
    :"CineHack no devolvió vídeo para esta ficha. Comprueba que pegaste tu manifiesto personal con TorBox habilitado.";
}
