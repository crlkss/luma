export function localRequest(req: Request) {
  const url = new URL(req.url);
  const host = req.headers.get("host") || url.host;
  const requestOrigin = new URL(`${url.protocol}//${host}`);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(requestOrigin.hostname)) throw new Error("Acceso disponible solo desde este equipo");
  const origin = req.headers.get("origin");
  if (origin && origin !== requestOrigin.origin)
    throw new Error("Origen no permitido");
  if (req.headers.get("sec-fetch-site") === "cross-site")
    throw new Error("Petición entre sitios no permitida");
}

