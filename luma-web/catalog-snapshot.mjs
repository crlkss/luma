import fs from "node:fs/promises";

const endpoint = "https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-catalog";
const watchProviders = {netflix:"8",disney:"337",prime:"119",hbo:"1899|1825",paramount:"531"};
const seed = JSON.parse(await fs.readFile(new URL("../multiverso-local/media-library/index.json",import.meta.url),"utf8"));
const liveTvGenres=new Set([10763,10764,10767]);
const liveFormats=/^(?:talk[ -]?show|reality(?:[ -]?tv)?|game[ -]?show|news|livestream|live tv|awards? show|special event|variety show|variety)$/i;
const liveShowTitle=/(?:^|\b)(?:the tonight show(?: starring)?(?: jimmy fallon| jay leno)?|the late show(?: with stephen colbert)?|late night with (?:seth meyers|jimmy fallon)|the late late show(?: with (?:james corden|craig ferguson))?|jimmy fallon|jimmy kimmel live|the daily show|last week tonight|real time with bill maher|the view|the talk|the graham norton show|the kelly clarkson show|the jennifer hudson show|the drew barrymore show|good morning america|today show|saturday night live|conan|ellen|la resistencia|el hormiguero|la revuelta|late motiv|running man|knowing bros|men on a mission|i live alone|2 days(?: &| and) 1 night|weekly idol|you quiz on the block|amazing saturday|radio star|hangout with yoo|the return of superman|new journey to the west|sixth sense|i can see your voice|the manager|omniscient interfering view|my little old boy|music bank|inkigayo|show! music core|m countdown|king of masked singer)(?:\b|$)/i;
const isProgram=(row,type)=>type==="tv"&&(
  (row.genre_ids||row.genres||[]).some(genre=>liveTvGenres.has(Number(typeof genre==="object"?genre?.id:genre)))||
  (row.genres||[]).some(genre=>typeof genre==="string"&&liveFormats.test(genre.trim()))||
  liveShowTitle.test(`${row.name||row.title||""} ${row.original_name||row.original_title||""}`.trim())
);

const read = async (path, params = {}) => {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({source:"tmdb",path,language:"es-MX",...params});
  const response = await fetch(url,{signal:AbortSignal.timeout(9000)});
  if (!response.ok) throw new Error(`Catálogo ${path}: ${response.status}`);
  return response.json();
};

const image = (file,size) => file ? `https://image.tmdb.org/t/p/${size}${file}` : "";
function media(row,type,platform) {
  return {id:row.id,type,platform,imdb:row.imdb_id||row.external_ids?.imdb_id||undefined,
    title:row.title||row.name,originalTitle:row.original_title||row.original_name,
    originalLanguage:row.original_language,overview:row.overview||"",
    poster:image(row.poster_path,"w342"),backdrop:image(row.backdrop_path,"w1280"),
    year:(row.release_date||row.first_air_date||"").slice(0,4),releaseDate:row.release_date||row.first_air_date||undefined,
    rating:row.vote_average||0,voteCount:row.vote_count,popularity:row.popularity,
    runtime:row.runtime||undefined,genres:row.genre_ids||row.genres?.map(genre=>genre.id),
    seasons:row.seasons?.map(({season_number,episode_count,name})=>({season_number,episode_count,name}))};
}

const safely = async (request, fallback) => {
  try { return await request; }
  catch (error) { console.warn(error.message); return fallback; }
};

export async function catalogSnapshot() {
  const keys = [...new Set(Object.keys(seed.titles).map(key => key.split(":").slice(0,2).join(":")))];
  const library = (await Promise.all(keys.map(async key => {
    const [type,id] = key.split(":");
    const [record,season] = await Promise.all([
      safely(read(`${type}/${id}`,{append_to_response:"external_ids"}),null),
      type === "tv" ? safely(read(`tv/${id}/season/1`),null) : null,
    ]);
    if (!record) {
      const source = Object.entries(seed.titles).find(([item])=>item===key||item.startsWith(key+":"))?.[1][0];
      return {id:Number(id),type,title:source.name.split(" · ")[0],overview:"",poster:"",backdrop:"",year:"",rating:0,
        seasons:type==="tv"?[{season_number:1,name:"Temporada 1",episode_count:Object.keys(seed.titles).filter(item=>item.startsWith(key+":1:")).length}]:undefined};
    }
    return {...media(record,type),
      episodes:season?.episodes?.map(({id,name,episode_number,season_number,overview,still_path,air_date,runtime}) =>
        ({id,name,episode_number,season_number,overview,still_path,air_date,runtime}))};
  }))).filter(row=>row&&!isProgram(row,row.type));

  const platformLists = await Promise.all(Object.entries(watchProviders).flatMap(([platform,ids]) =>
    ["movie","tv"].flatMap(type => ["popularity.desc","vote_average.desc"].map(async sort => {
      const key = `${platform}:${type}:${sort}`;
      const result = await safely(read(`discover/${type}`,{watch_region:"MX",with_watch_providers:ids,
        with_watch_monetization_types:"flatrate|ads",sort_by:sort,
        ...(sort==="vote_average.desc"?{"vote_count.gte":"180"}:{})}),{results:[]});
      return [key,result.results.filter(row=>!row.adult&&!isProgram(row,type)).map(row=>media(row,type,platform))];
    }))));
  const month=Number(new Intl.DateTimeFormat("es-MX",{timeZone:"America/Mexico_City",month:"numeric"}).format(new Date()));
  const seasonal=month===10?"3335":month>=11||month===1?"207317":month===2?"160404":month>=6&&month<=8?"14714":"";
  const regional = await Promise.all([
    ["movie","",{}],["tv","",{}],
    ["movie","Mejor valoradas",{sort_by:"vote_average.desc","vote_count.gte":"200"}],
    ["tv","Mejor valoradas",{sort_by:"vote_average.desc","vote_count.gte":"200"}],
    ["movie","Historias reales",{with_keywords:"9672"}],
    ["movie","De temporada",seasonal?{with_keywords:seasonal}:{with_genres:"12"}],
    ["movie","Giros inesperados",{with_genres:"9648,53"}],
    ["tv","Realidades extrañas",{with_genres:"10765,9648"}],
    ["movie","Anime",{with_genres:"16",with_original_language:"ja"}],
    ["tv","Anime",{with_genres:"16",with_original_language:"ja"}],
    ["tv","K-dramas",{with_genres:"18",with_origin_country:"KR",with_original_language:"ko","vote_count.gte":"15"}],
  ].map(async ([type,facet,filters])=>{
    const pages=await Promise.all([1,2,3].map(page=>safely(read(`discover/${type}`,{
      watch_region:"MX",with_watch_monetization_types:"flatrate|free|ads|rent|buy",page:String(page),
      [type==="tv"?"first_air_date.lte":"primary_release_date.lte"]:new Date().toISOString().slice(0,10),...filters,
    }),{results:[]})));
    return [`${type}:${facet}`,pages.flatMap(page=>page.results)
      .filter(row=>!row.adult&&!isProgram(row,type)).map(row=>media(row,type))];
  }));
  const festival=await Promise.all([915935,497828,496243,505192].map(id=>safely(read("movie/"+id),null)));
  return {library,platforms:Object.fromEntries(platformLists),regional:Object.fromEntries(regional),
    festival:festival.filter(row=>row&&!row.adult).map(row=>media(row,"movie"))};
}
