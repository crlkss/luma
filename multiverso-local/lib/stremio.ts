import { httpUrl, providerJson } from "./security";
import { ProviderConfig } from "./types";
export type Resource = "catalog" | "meta" | "stream" | "subtitles";
export function parseManifestUrl(value: string) {
  let url: URL;
  try {
    url = httpUrl(value.trim().replace(/^stremio:\/\//i, "https://"));
  } catch {
    throw new Error("Introduce un enlace HTTP, HTTPS o Stremio válido, sin credenciales en el dominio.");
  }
  if (!url.pathname.endsWith("/manifest.json") || url.hash) {
    throw new Error("Introduce el enlace del manifiesto del complemento (manifest.json).");
  }
  return url;
}
export function validateManifest(manifest: any) {
  if (manifest?.scrapers && !manifest.resources) {
    throw new Error("Este enlace es un complemento JavaScript de Nuvio. Prisma necesita un manifiesto de Stremio.");
  }
  if (typeof manifest?.id !== "string" || !manifest.id ||
      !Array.isArray(manifest.types) || !manifest.types.length ||
      !Array.isArray(manifest.resources) || !manifest.resources.length) {
    throw new Error("El proveedor no devolvió un manifiesto Stremio válido.");
  }
  if (manifest.behaviorHints?.configurationRequired) {
    throw new Error("Configura el complemento en su sitio y pega tu enlace personal.");
  }
}
export function supports(
  manifest: any,
  resource: Resource,
  type: string,
  id: string,
) {
  return (
    (manifest.types || []).includes(type) &&
    (resource==="catalog"||!manifest.idPrefixes?.length||manifest.idPrefixes.some((prefix:string)=>id.startsWith(prefix))) &&
    (manifest.resources || []).some((r: any) =>
      typeof r === "string"
        ? r === resource
        : r.name === resource &&
          (!r.types || r.types.includes(type)) &&
          (resource==="catalog"||!r.idPrefixes ||
            r.idPrefixes.some((prefix: string) => id.startsWith(prefix))),
    )
  );
}
export function resourceUrl(
  manifestUrl: string,
  resource: Resource,
  type: string,
  id: string,
  extra: Record<string, string> = {},
) {
  const url = new URL(manifestUrl);
  const base = url.pathname.replace(/\/manifest\.json$/, "");
  const args = Object.entries(extra)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  url.pathname = `${base}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id)}${args ? "/" + args : ""}.json`;
  return url.toString();
}
export async function addonResource(
  c: ProviderConfig,
  resource: Resource,
  type: string,
  id: string,
  extra: Record<string, string> = {},
) {
  const origin=new URL(c.url).origin;
  const manifest = await providerJson(c.url,undefined,origin);
  if (!supports(manifest, resource, type, id))
    throw new Error("El complemento no declara este recurso o identificador");
  if(resource==="catalog"&&Array.isArray(manifest.catalogs)&&
     !manifest.catalogs.some((catalog:any)=>catalog?.type===type&&catalog?.id===id))
    throw new Error("El complemento no declara este catálogo");
  return providerJson(resourceUrl(c.url, resource, type, id, extra),undefined,origin);
}
