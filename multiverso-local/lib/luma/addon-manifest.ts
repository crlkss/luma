export const nuvioRepositories = [
  {id:"kenneth", name:"Latino Providers", group:"Latino", repository:"KennethJYS/Nuvio-Providers-Latino"},
  {id:"adrian", name:"Nuvio Latino", group:"Latino", repository:"adrianjael/pluggin-latino"},
  {id:"yoru", name:"Yoru’s Repo", group:"Multilenguaje", repository:"yoruix/nuvio-providers"},
  {id:"all-in-one", name:"All-in-One-Nuvio", group:"Multilenguaje", repository:"D3adlyRocket/All-in-One-Nuvio"},
] as const;

export function nuvioManifestUrl(repository: string) {
  return `https://raw.githubusercontent.com/${repository}/refs/heads/main/manifest.json`;
}

type ManifestSummary = {kind:"http"|"script"; name?:string; version?:string};

export function describeAddonManifest(value: unknown): ManifestSummary {
  if(!value || typeof value!=="object")throw new Error("El conector no devolvió un manifiesto válido.");
  const manifest=value as Record<string,unknown>;
  const summary={
    name:typeof manifest.name==="string"?manifest.name.trim().slice(0,80):undefined,
    version:typeof manifest.version==="string"?manifest.version.trim().slice(0,30):undefined,
  };
  if(Array.isArray(manifest.scrapers))return {...summary,kind:"script"};
  if(typeof manifest.id!=="string" || !manifest.id.trim() ||
    !Array.isArray(manifest.types) || !manifest.types.length || !manifest.types.every(type=>typeof type==="string") ||
    !Array.isArray(manifest.resources) || !manifest.resources.some(resource=>
      typeof resource==="string" && ["catalog","meta","stream","subtitles"].includes(resource) ||
      resource!=null && typeof resource==="object" && ["catalog","meta","stream","subtitles"].includes(resource.name)))
    throw new Error("El manifiesto debe declarar tipos y recursos HTTP de catálogo, vídeo o subtítulos.");
  return {...summary,kind:"http"};
}

export function requireHttpAddon(value: unknown) {
  const summary=describeAddonManifest(value);
  if(summary.kind==="script")throw new Error("Este repositorio de Nuvio contiene plugins JavaScript. Para Luma necesitas un complemento que publique recursos JSON por HTTPS.");
  const hints=(value as {behaviorHints?:{configurationRequired?:boolean}}).behaviorHints;
  if(hints?.configurationRequired)throw new Error("Configura el complemento en su sitio y pega tu enlace personal.");
  return summary;
}
