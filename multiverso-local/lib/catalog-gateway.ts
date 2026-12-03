const endpoint = "https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-catalog";
type CatalogStatus = { version?:number; tmdb?:boolean; tvdb?:boolean; cinemeta?:boolean };
let availability: {until:number;value:Promise<CatalogStatus>} | undefined;

export async function gatewayRead(source:string,path="",parameters=new URLSearchParams(),timeout=5000) {
  const url=new URL(endpoint);
  url.search=new URLSearchParams(parameters).toString();
  url.searchParams.set("source",source);
  if(path)url.searchParams.set("path",path);
  return fetch(url,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(timeout)});
}

export function gatewayStatus():Promise<CatalogStatus> {
  if(availability && availability.until>Date.now())return availability.value;
  const value=gatewayRead("status","",undefined,1300).then(async response=>{
    if(!response.ok)return {};
    const data=await response.json() as CatalogStatus;
    return data.version===1?data:{};
  }).catch(()=>({}));
  availability={until:Date.now()+60_000,value};
  return value;
}
