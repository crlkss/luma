export function httpUrl(value: string) {
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
    throw new Error("Usa una URL HTTP(S) sin credenciales");
  return u;
}
