const tmdbRoute = /^(?:(?:discover|watch\/providers)\/(?:movie|tv)|search\/(?:movie|tv|multi|company)|(?:movie|tv)\/[1-9]\d{0,9}(?:\/(?:recommendations|images|external_ids|watch\/providers|season\/\d{1,3}))?)$/;
const cineRoute = /^(?:meta\/(?:movie|series)\/tt\d{7,10}|catalog\/(?:movie|series)\/top(?:\/[^/]{1,320})?)$/;
const tvdbRoute = /^(?:search\/remoteid\/tt\d{7,10}|(?:series|movies)\/[1-9]\d{0,9}\/translations\/spa|series\/[1-9]\d{0,9}\/episodes\/official\/spa)$/;
const parameters = new Set([
  "language","page","query","region","watch_region","sort_by","include_image_language","append_to_response",
  "with_watch_providers","with_watch_monetization_types","with_genres","with_companies","with_keywords",
  "with_original_language","with_origin_country","vote_count.gte","vote_average.gte","first_air_date.lte",
  "first_air_date.gte","primary_release_date.lte","primary_release_date.gte","release_date.lte","release_date.gte",
  "year","first_air_date_year",
]);
const cache = new Map<string,{until:number;body:string}>();
const pending = new Map<string,Promise<string>>();
const quota = new Map<string,{until:number;count:number}>();
let tvdbToken: {until:number;value:Promise<string>} | undefined;
let tmdbHealth: {until:number;value:Promise<boolean>} | undefined;

function tmdbReady(token:string|undefined,key:string|undefined) {
  if(!token&&!key)return Promise.resolve(false);
  if(tmdbHealth&&tmdbHealth.until>Date.now())return tmdbHealth.value;
  const check=new URL("https://api.themoviedb.org/3/configuration");
  if(!token)check.searchParams.set("api_key",key!);
  const value=fetch(check,{headers:token?{Authorization:"Bearer "+token}:{},
    redirect:"error",signal:AbortSignal.timeout(1000)}).then(async response=>{
      await response.body?.cancel();
      return response.ok;
    }).catch(()=>false);
  tmdbHealth={until:Date.now()+45_000,value};
  return value;
}

function reply(body: unknown, status = 200, ttl = 0) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status, headers: {
      "Content-Type":"application/json; charset=utf-8",
      "Cache-Control":ttl ? `public, max-age=${ttl}` : "no-store",
    },
  });
}

function tvdbAuth() {
  if(tvdbToken && tvdbToken.until>Date.now())return tvdbToken.value;
  const value=(async()=>{
    const response=await fetch("https://api4.thetvdb.com/v4/login",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(3500),headers:{"Content-Type":"application/json"},
      body:JSON.stringify({apikey:Deno.env.get("TVDB_API_KEY"),pin:Deno.env.get("TVDB_PIN")||undefined}),
    });
    if(!response.ok)throw Error("TVDB");
    const {data}=await response.json();
    if(typeof data?.token!=="string")throw Error("TVDB");
    return data.token as string;
  })();
  tvdbToken={until:Date.now()+3_600_000,value};
  void value.catch(()=>{if(tvdbToken?.value===value)tvdbToken=undefined;});
  return value;
}

Deno.serve(async request => {
  if(request.method!=="GET")return reply({error:"Método no disponible."},405);
  const input=new URL(request.url),source=input.searchParams.get("source"),path=input.searchParams.get("path")||"";
  const token=Deno.env.get("TMDB_TOKEN"),key=Deno.env.get("TMDB_API_KEY"),tvdb=!!Deno.env.get("TVDB_API_KEY");
  if(source==="status")return reply({version:1,tmdb:await tmdbReady(token,key),tvdb,cinemeta:true},200,30);
  const address=source==="tmdb"&&tmdbRoute.test(path)&&(token||key)?new URL("https://api.themoviedb.org/3/"+path):
    source==="cinemeta"&&cineRoute.test(path)?new URL("https://v3-cinemeta.strem.io/"+path.split("/").map((part,index)=>
      index===3?part.split("&").map(field=>field.split("=").map(encodeURIComponent).join("=")).join("&"):encodeURIComponent(part)).join("/")+".json"):
    source==="tvdb"&&tvdbRoute.test(path)&&tvdb?new URL("https://api4.thetvdb.com/v4/"+path):null;
  if(!address)return reply({error:"Recurso de catálogo no disponible."},404);
  for(const [name,value] of input.searchParams){
    if(name==="source"||name==="path"||name==="include_adult")continue;
    if(!parameters.has(name)||value.length>150||address.searchParams.has(name))return reply({error:"Filtro inválido."},400);
    if(name==="page"&&(!/^\d{1,3}$/.test(value)||Number(value)<(source==="tvdb"?0:1)||Number(value)>500))
      return reply({error:"Página inválida."},400);
    if(name==="append_to_response"&&!/^(?:external_ids|credits)(?:,(?:external_ids|credits))?$/.test(value))
      return reply({error:"Recurso adicional inválido."},400);
    address.searchParams.set(name,value);
  }
  if(source==="tmdb"&&(/^(?:search|discover)\//.test(path)))address.searchParams.set("include_adult","false");
  address.searchParams.sort();
  const id=address.toString(), now=Date.now(),hit=cache.get(id);
  const ttl=path.startsWith("search/")?300:1800;
  if(hit&&hit.until>now)return reply(hit.body,200,ttl);
  const ip=request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()||"unknown";
  const bucket=quota.get(ip);
  const account=bucket&&bucket.until>now?bucket:{until:now+60_000,count:0};
  if(quota.size>=1024&&!quota.has(ip))quota.delete(quota.keys().next().value!);
  quota.set(ip,account);
  if(++account.count>100||pending.size>=48)return reply({error:"Intenta de nuevo en unos instantes."},429);
  let task=pending.get(id);
  if(!task){
    task=(async()=>{
      const headers=new Headers();
      if(source==="tmdb"){
        if(token)headers.set("Authorization","Bearer "+token);
        else address.searchParams.set("api_key",key!);
      }
      if(source==="tvdb")headers.set("Authorization","Bearer "+await tvdbAuth());
      const options={headers,signal:AbortSignal.timeout(4500),redirect:"manual" as const};
      let result:Response;
      try{result=await fetch(address,options);}
      catch(error){
        console.warn("catalog_transport",source,error instanceof Error?error.name:"unknown");
        throw Error("transport");
      }
      if(source==="cinemeta"&&[301,302,303,307,308].includes(result.status)){
        const next=new URL(result.headers.get("location")||"",address);
        if(!["https://cinemeta-catalogs.strem.io","https://v3-cinemeta.strem.io"].includes(next.origin)||
          next.username||next.password)throw Error("upstream");
        result=await fetch(next,options);
      }
      if(!result.ok){
        console.warn("catalog_upstream",source,result.status);
        throw Error(result.status===404?"404":"upstream");
      }
      const body=await result.text();
      if(body.length>4_000_000)throw Error("size");
      const parsed=JSON.parse(body);
      const rows=parsed.results||parsed.metas;
      if(Array.isArray(rows)){
        const clean=rows.filter((item: {adult?:boolean;genres?:string[];media_type?:string})=>
          !item?.adult&&!item?.genres?.includes("Adult")&&item?.media_type!=="person");
        if(parsed.results)parsed.results=clean;else parsed.metas=clean;
      }
      if(parsed.adult||parsed.meta?.adult||parsed.meta?.genres?.includes("Adult"))throw Error("404");
      const output=JSON.stringify(parsed);
      if(output.length<=250_000){
        if(cache.size>=80)cache.delete(cache.keys().next().value!);
        cache.set(id,{until:Date.now()+ttl*1000,body:output});
      }
      return output;
    })().finally(()=>pending.delete(id));
    pending.set(id,task);
  }
  try{return reply(await task,200,ttl);}
  catch(error){
    const reason=error instanceof Error?error.message:"";
    const category=["404","transport","upstream","size"].includes(reason)?reason:"invalid-response";
    return reply({error:"Metadatos no disponibles.",category},category==="404"?404:502);
  }
});
