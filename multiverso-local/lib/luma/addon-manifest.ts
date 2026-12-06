export const nuvioRepositories = [
  {id:"kenneth", name:"Latino Providers", group:"Latino", repository:"KennethJYS/Nuvio-Providers-Latino"},
  {id:"adrian", name:"Nuvio Latino · AdrianJael", group:"Latino", repository:"adrianjael/pluggin-latino"},
  {id:"yoru", name:"Yoru’s Repo", group:"Multilenguaje", repository:"yoruix/nuvio-providers"},
  {id:"all-in-one", name:"All-in-One-Nuvio", group:"Multilenguaje", repository:"D3adlyRocket/All-in-One-Nuvio"},
  {id:"tico", name:"Nuvio Latam+ · TicoLibre", group:"Latino", repository:"ticolibre/NuvioLatam"},
  {id:"latinuvio", name:"Latinuvio V2", group:"Latino", repository:"latinokodi/latinuvio-V2"},
  {id:"spidey", name:"Spidey’s Providers", group:"Multilenguaje", repository:"Abinanthankv/NuvioRepo"},
  {id:"alexis", name:"Nuvio Latino Plus · AlexisAltamar", group:"Latino", repository:"AlexisAltamar/Nuvio-Latino-Plus"},
  {id:"phisher", name:"Phisher’s Providers", group:"Multilenguaje", repository:"phisher98/phisher-nuvio-providers"},
] as const;

export function nuvioManifestUrl(repository: string) {
  return `https://raw.githubusercontent.com/${repository}/refs/heads/${repository==="Abinanthankv/NuvioRepo"?"master":"main"}/manifest.json`;
}

type ManifestSummary = {kind:"http"|"script"; name?:string; version?:string; streams?:boolean; plugins?:number; tmdbStreams?:boolean};

export function describeAddonManifest(value: unknown): ManifestSummary {
  if(!value || typeof value!=="object")throw new Error("El conector no devolvió un manifiesto válido.");
  const manifest=value as Record<string,unknown>;
  const summary={
    name:typeof manifest.name==="string"?manifest.name.trim().slice(0,80):undefined,
    version:typeof manifest.version==="string"?manifest.version.trim().slice(0,30):undefined,
  };
  const plugins=manifest.scrapers??manifest.providers;
  if(Array.isArray(plugins))return {...summary,kind:"script",plugins:plugins.length};
  if(typeof manifest.id!=="string" || !manifest.id.trim() ||
    !Array.isArray(manifest.types) || !manifest.types.length || !manifest.types.every(type=>typeof type==="string") ||
    !Array.isArray(manifest.resources) || !manifest.resources.some(resource=>
      typeof resource==="string" && ["catalog","meta","stream","subtitles"].includes(resource) ||
      resource!=null && typeof resource==="object" && ["catalog","meta","stream","subtitles"].includes(resource.name)))
    throw new Error("El manifiesto debe declarar tipos y recursos HTTP de catálogo, vídeo o subtítulos.");
  const types=manifest.types.filter(type=>type==="movie"||type==="series");
  const streams=types.length>0&&manifest.resources.some(resource=>resource==="stream" ||
    resource?.name==="stream"&&(!Array.isArray(resource.types)||types.some(type=>resource.types.includes(type))));
  return {...summary,kind:"http",streams,tmdbStreams:streams&&declaresTmdbStreams(manifest)};
}

export function requireHttpAddon(value: unknown, playbackOnly = false) {
  const summary=describeAddonManifest(value);
  if(summary.kind==="script")throw new Error("Este enlace es un repositorio de plugins de Nuvio. Para añadir una fuente de vídeo, pega el enlace del complemento HTTPS que ofrece la reproducción.");
  const hints=(value as {behaviorHints?:{configurationRequired?:boolean}}).behaviorHints;
  if(hints?.configurationRequired)throw new Error("Configura el complemento en su sitio y pega tu enlace personal.");
  if(playbackOnly&&!summary.streams)throw new Error("El complemento no ofrece vídeo para películas ni series.");
  return summary;
}

function declaresTmdbStreams(manifest: {
  idPrefixes?: unknown;
  resources?: unknown;
}) {
  const hasTmdb=(prefixes:unknown)=>Array.isArray(prefixes)&&prefixes.includes("tmdb:");
  return hasTmdb(manifest.idPrefixes)||Array.isArray(manifest.resources)&&manifest.resources.some(resource=>
    resource?.name==="stream"&&hasTmdb(resource.idPrefixes));
}
