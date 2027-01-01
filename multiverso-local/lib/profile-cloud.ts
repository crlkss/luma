import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, list } from "./db";
import { findLegacyProfileImports, profileRows, rememberProfileImport, transaction, type CloudChange } from "./cloud-storage";
import type { Profile } from "./types";

const configuration = z.object({
  url: z.string().trim().regex(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i).transform(url => url.replace(/\/$/, "")),
  key: z.string().trim().regex(/^(sb_publishable_[a-zA-Z0-9_-]+|eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)$/).max(600),
}).refine(({ key }) => {
  if (key.startsWith("sb_publishable_")) return true;
  try { return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role === "anon"; }
  catch { return false; }
}, "Usa la clave pública de Supabase.");
const pinInput = z.string().regex(/^(?:[0-9]{4,8})?$/);
const profileId = z.string().uuid();
const loginName = z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{3,32}$/);
const newPin = z.string().regex(/^\d{4}$/);
const validLocalId = z.string().regex(/^[a-z0-9_-]{1,80}$/i);
const profileInput = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  avatar: z.string().regex(/^data:image\/(?:webp|png);base64,[a-z0-9+/]+={0,2}$/i).max(180000).optional(),
});
type Config = z.infer<typeof configuration>;
type Link = Config & { code: string };
type CloudProfile = Profile & { locked: boolean };
type RemoteChange = { kind: string; id: string; data: string | null; revision: number };
type RemoteResult = { version?: number; selected?: string; parties?: unknown[]; code?: string; profiles?: CloudProfile[]; token?: string; changes?: RemoteChange[]; error?: string; locked?: boolean };
const runtime = globalThis as unknown as {
  prismaFamily?: { tokens: Map<string, string>; queue: Promise<unknown>; lastSync?: number; error?: string };
};
const session: NonNullable<typeof runtime.prismaFamily> =
  runtime.prismaFamily ??= { tokens: new Map(), queue: Promise.resolve() };

function savedLink(): Link | undefined {
  const row = db().prepare("SELECT data FROM cloud_link WHERE id=1").get();
  return row ? JSON.parse(String(row.data)) : undefined;
}
export function hasCloudLink() { return !!savedLink(); }

function profileLink(id:string):Link|undefined {
  const row=db().prepare("SELECT data FROM cloud_profile_links WHERE id=?").get(id);
  return row?JSON.parse(String(row.data)):savedLink();
}

function rememberLink(id:string,link:Link) {
  db().prepare("INSERT OR REPLACE INTO cloud_profile_links VALUES(?,?)").run(id,JSON.stringify(link));
}

function environmentConfig() {
  const parsed = configuration.safeParse({
    url: process.env.PRISMA_SUPABASE_URL || "https://simmoxdguvnigzulgpbf.supabase.co",
    key: process.env.PRISMA_SUPABASE_PUBLIC_KEY || "sb_publishable_bzm0bq9HzD9hIUbseKdmTQ_0MtnKUBV",
  });
  return parsed.success ? parsed.data : undefined;
}

function serialize<T>(operation: () => Promise<T>) {
  const task = session.queue.then(operation);
  session.queue = task.catch(() => {});
  return task;
}

class ProfileLockError extends Error {}

async function rpc(config: Config, request: object, service:"prisma_family_sync"|"luma_profile"|"luma_community"|"luma_cast"|"luma_social_chat"|"luma_provider_sync"="prisma_family_sync"): Promise<RemoteResult> {
  let response: Response;
  try {
    response = await fetch(`${config.url}/rest/v1/rpc/${service}`, {
      method: "POST",
      headers: { apikey: config.key, "Content-Type": "application/json" },
      body: JSON.stringify({ request }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
  } catch { throw new Error("La nube está desconectada. Tus cambios guardados en este equipo se enviarán al reconectar."); }
  if (!response.ok) {
    if (response.status === 404) throw new Error(service==="luma_profile"?
      "La nube todavía no tiene activados los perfiles sociales.":"La sincronización de Prisma todavía no está activada en este proyecto.");
    throw new Error("Supabase rechazó la conexión. Revisa la URL y la clave pública.");
  }
  const result = await response.json() as RemoteResult;
  if (result.locked) throw new ProfileLockError(result.error);
  if (result.error) throw new Error(result.error);
  return result;
}

export function cloudProfileFlags(id: string) {
  const record = db().prepare("SELECT locked FROM cloud_profiles WHERE id=?").get(id);
  return { cloud: !!record, locked: !!record?.locked, needsPin: !!record?.locked && !session.tokens.has(id) };
}

export function requireProfile(id: string) {
  if (importedProfile(id)) throw new Error("Selecciona la versión sincronizada de este perfil.");
  if (cloudProfileFlags(id).needsPin) throw new Error("Abre el perfil con su PIN.");
}

export function importedProfile(id: string) {
  return db().prepare("SELECT cloud_id FROM cloud_profile_imports WHERE local_id=?").get(id)?.cloud_id as string | undefined;
}

function refreshRoster(link:Link,profiles: CloudProfile[]) {
  const database = db();
  transaction(database, () => {
    database.exec("INSERT INTO cloud_applying VALUES(1)");
    const upsert = database.prepare("INSERT INTO cloud_profiles(id,locked) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET locked=excluded.locked");
    const attach=database.prepare("INSERT OR IGNORE INTO cloud_profile_links VALUES(?,?)");
    const connection=JSON.stringify(link);
    const save = database.prepare(`INSERT INTO documents(namespace,id,data,updated_at) VALUES('profiles',?,?,?)
      ON CONFLICT(namespace,id) DO UPDATE SET data=excluded.data WHERE data<>excluded.data`);
    for (const profile of profiles) {
      if (!profile.locked) session.tokens.delete(profile.id);
      upsert.run(profile.id, Number(profile.locked));
      const { locked: _locked, ...value } = profile;
      save.run(value.id, JSON.stringify(value), Date.now());
      attach.run(profile.id,connection);
    }
    database.exec("DELETE FROM cloud_applying");
  });
}

async function pullRoster(link: Link) {
  const { profiles } = await rpc(link, { action: "roster", code: link.code });
  if (!profiles) throw new Error("No se pudo leer la lista del grupo.");
  refreshRoster(link,profiles);
}

async function syncProfile(link: Link, id: string) {
  const database = db();
  const namespaces = [`progress:${id}`, `watchlist:${id}`, `watchnotes:${id}`] as const;
  for (let page = 0; page < 4; page++) {
    const record = database.prepare("SELECT cursor,locked FROM cloud_profiles WHERE id=?").get(id);
    if (!record || (record.locked && !session.tokens.has(id))) return;
    const pending = database.prepare(`SELECT sequence,namespace,id,data,authored_at AS authoredAt FROM cloud_outbox
      WHERE namespace IN (?,?,?) ORDER BY sequence LIMIT 60`).all(...namespaces) as CloudChange[];
    const { changes = [] } = await rpc(link, {
      action: "sync", code: link.code, profileId: id, token: session.tokens.get(id),
      cursor: Number(record.cursor),
      changes: pending.map(({ namespace, id, data, authoredAt }) => ({ kind: namespace.split(":")[0], id, data, authoredAt })),
    }).catch(error => {
      if (error instanceof ProfileLockError) session.tokens.delete(id);
      throw error;
    });
    transaction(database, () => {
      database.exec("INSERT INTO cloud_applying VALUES(1)");
      const ack = database.prepare("DELETE FROM cloud_outbox WHERE sequence=?");
      for (const entry of pending) ack.run(entry.sequence!);
      const newer = database.prepare("SELECT 1 FROM cloud_outbox WHERE namespace=? AND id=?");
      const save = database.prepare(`INSERT INTO documents(namespace,id,data,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(namespace,id) DO UPDATE SET data=excluded.data WHERE data<>excluded.data`);
      const remove = database.prepare("DELETE FROM documents WHERE namespace=? AND id=?");
      for (const entry of changes) {
        const namespace = `${entry.kind}:${id}`;
        if (!namespaces.some(item => item === namespace) || newer.get(namespace, entry.id)) continue;
        if (entry.data === null) remove.run(namespace, entry.id);
        else save.run(namespace, entry.id, entry.data, Date.now());
      }
      if (changes.length) database.prepare("UPDATE cloud_profiles SET cursor=? WHERE id=?").run(changes.at(-1)!.revision, id);
      database.exec("DELETE FROM cloud_applying");
    });
    if (pending.length < 60 && changes.length < 200) return;
  }
}

export async function decorateProfiles() {
  const profiles = await list<Profile>("profiles");
  const groupHasProfiles = profiles.some(profile => cloudProfileFlags(profile.id).cloud);
  if (groupHasProfiles) {
    const database = db();
    for (const match of findLegacyProfileImports(database)) rememberProfileImport(database, match.local_id, match.cloud_id);
  }
  return profiles.filter(profile => !importedProfile(profile.id) && !(
    groupHasProfiles && profile.id === "default" && profile.name === "Mi perfil" &&
    !profile.avatar && !profileRows(db(), profile.id).length
  )).map(profile => ({ ...profile, ...cloudProfileFlags(profile.id) }));
}

async function connect(action: "create" | "join", body: Record<string, unknown>) {
  if (savedLink()) throw new Error("Este equipo ya está vinculado a un grupo.");
  const invite = String(body.code ?? "").trim();
  let invitation: Record<string, unknown> | undefined;
  if (action === "join" && /^prisma1\.[a-z0-9_-]{8,1400}$/i.test(invite)) {
    try { invitation = JSON.parse(Buffer.from(invite.slice(8), "base64url").toString()); }
    catch { throw new Error("La invitación no es válida."); }
  }
  const config = invitation ? configuration.parse(invitation)
    : body.url || body.key ? configuration.parse(body) : environmentConfig();
  if (!config) throw new Error("Introduce la URL y la clave pública del proyecto.");
  const code = action === "create"
    ? (await rpc(config, { action })).code
    : z.string().regex(/^[a-f0-9]{48}$/).parse(String(invitation?.code ?? invite).toLowerCase());
  if (!code) throw new Error("No se pudo crear el grupo.");
  const link = { ...config, code };
  await pullRoster(link);
  db().prepare("INSERT INTO cloud_link VALUES(1,?)").run(JSON.stringify(link));
}

async function addProfile(link: Link | undefined, body: Record<string, unknown>) {
  const localId = body.localId === undefined ? undefined : validLocalId.parse(body.localId);
  if (localId && (cloudProfileFlags(localId).cloud || importedProfile(localId))) throw new Error("Este perfil ya está sincronizado.");
  const local = localId && (await list<Profile>("profiles")).find(profile => profile.id === localId);
  if (localId && !local) throw new Error("El perfil local ya no está disponible.");
  const profile = profileInput.parse(local ? { ...local, ...body } : body);
  const id = randomUUID();
  const handle = body.handle === undefined && link ? undefined : loginName.parse(body.handle);
  const pin = handle ? newPin.parse(body.pin) : pinInput.parse(body.pin ?? "");
  const config = link ?? environmentConfig();
  if (!config) throw new Error("La conexión a la nube no está configurada.");
  const result = await rpc(config, { action: link ? "add" : "register", code: link?.code, profileId: id, profile, pin, handle });
  const code=result.code??link?.code;
  if(!code)throw new Error("No se pudo vincular el perfil con la nube.");
  const connected={...config,code};
  if (result.token) session.tokens.set(id, result.token);
  const database = db();
  transaction(database, () => {
    database.prepare("INSERT OR REPLACE INTO cloud_link VALUES(1,?)").run(JSON.stringify(connected));
    database.prepare("INSERT INTO cloud_profiles(id,locked) VALUES(?,?)").run(id, Number(!!pin));
    rememberLink(id,connected);
    const save = database.prepare("INSERT INTO documents(namespace,id,data,updated_at) VALUES(?,?,?,?)");
    save.run("profiles", id, JSON.stringify({ ...profile, id, loginName:handle }), Date.now());
    if (localId) for (const row of profileRows(database, localId)) {
      save.run(`${row.namespace.split(":")[0]}:${id}`, row.id, row.data, Date.now());
    }
    if (localId) rememberProfileImport(database, localId, id);
  });
  try { await syncProfile(connected, id); session.lastSync = Date.now(); session.error = undefined; }
  catch (error) { session.error = (error as Error).message; }
  return id;
}

export function updateCloudProfile(id: string, changes?: Profile) {
  return serialize(async () => {
    const link = profileLink(id);
    if (!link) throw new Error("Inicia sesión con tu usuario y PIN.");
    requireProfile(id);
    if (!changes) {
      await rpc(link, { action: "delete", code: link.code, profileId: id, token: session.tokens.get(id) });
      const database=db();
      const namespaces=[`progress:${id}`,`watchlist:${id}`,`watchnotes:${id}`] as const;
      transaction(database,()=>{
        database.prepare("DELETE FROM cloud_profiles WHERE id=?").run(id);
        database.prepare("DELETE FROM cloud_profile_links WHERE id=?").run(id);
        database.prepare("DELETE FROM documents WHERE (namespace='profiles' AND id=?) OR namespace IN (?,?,?)").run(id,...namespaces);
        database.prepare("DELETE FROM cloud_outbox WHERE namespace IN (?,?,?)").run(...namespaces);
      });
      session.tokens.delete(id);
    } else {
      await rpc(link, { action: "edit", code: link.code, profileId: id, token: session.tokens.get(id), profile: profileInput.parse(changes) });
    }
    await pullRoster(link);
  });
}

export function cloudAction(body: Record<string, unknown>) {
  return serialize(async () => {
    const action = body.action;
    if (action === "create" || action === "join") await connect(action, body);
    let link = savedLink();
    let selected: string | undefined;
    if (action === "login") {
      const config = link ?? environmentConfig();
      if (!config) throw new Error("La conexión a la nube no está configurada.");
      const handle=loginName.parse(body.handle);
      const result = await rpc(config, {action, handle, pin:newPin.parse(body.pin)});
      if (!result.selected || !result.token || !result.code) throw new Error("No se pudo iniciar sesión.");
      const remote = { ...config, code:result.code };
      const cached=(await list<Profile>("profiles")).find(profile=>profile.id===result.selected);
      refreshRoster(remote,[{name:handle,color:"#303030",...cached,id:result.selected,loginName:handle,locked:true}]);
      rememberLink(result.selected,remote);
      db().prepare("INSERT OR REPLACE INTO cloud_link VALUES(1,?)").run(JSON.stringify(remote));
      link = remote;
      session.tokens.set(result.selected,result.token);
      selected=result.selected;
      await pullRoster(link).catch(()=>{});
      await syncProfile(link, selected).catch(error=>{session.error=(error as Error).message;});
    }
    if (action === "add") {
      if(body.handle!==undefined){
        const config=link??environmentConfig();
        if(!config||(await rpc(config,{action:"capabilities"}).catch(()=>undefined))?.version!==2)throw new Error("Activa la actualización de perfiles en Supabase.");
      }
      selected = await addProfile(link, body);
      link = savedLink();
    }
    if(action==="providers-sync"||action==="cast"||action==="community"||(typeof action==="string"&&/^profile-(?:card|review)-/.test(action))){
      const id=profileId.parse(body.profileId);
      const account=profileLink(id);
      const token=session.tokens.get(id);
      if(!account||!token)throw new Error("Abre tu perfil con su PIN.");
      return {...await rpc(account,{...body,action,profileId:id,token},action==="providers-sync"?"luma_provider_sync":action==="cast"?"luma_cast":action==="community"?"luma_community":"luma_profile"),connected:true,configured:true};
    }
    if (typeof action === "string" && (action.startsWith("party-")||action.startsWith("social-"))) {
      const id = profileId.parse(body.profileId);
      const account=profileLink(id);
      if (!account || !session.tokens.has(id)) throw new Error("Abre tu perfil con su PIN para usar la sala.");
      const result = await rpc(account,{...body,action,code:account.code,profileId:id,token:session.tokens.get(id)},action.startsWith("social-")?"luma_social_chat":"prisma_family_sync");
      return {...result,connected:true,configured:true};
    }
    if (link) {
      let account=typeof body.profileId==="string"?profileLink(body.profileId)??link:link;
      if (action === "unlock" || action === "pin" || action === "claim") {
        const id = profileId.parse(body.profileId);
        const pin = action === "claim" ? newPin.parse(body.pin) : pinInput.parse(body.pin);
        const handle = action === "claim" ? loginName.parse(body.handle) : undefined;
        const profile = (await list<Profile>("profiles")).find(item => item.id === id);
        if (!profile || !cloudProfileFlags(id).cloud) throw new Error("No encontramos ese perfil en este equipo.");
        const byUser=action==="unlock"&&profile.loginName&&/^\d{4}$/.test(pin);
        const result = await rpc(account, action === "unlock"
          ? byUser?{action:"login",handle:profile.loginName,pin}:{action,code:account.code,profileId:id,pin}
          : { action: "edit", code: account.code, profileId: id, token: session.tokens.get(id), profile, pin, handle });
        if(byUser){
          if(result.selected!==id||!result.code)throw new Error("Vuelve a iniciar sesión con el usuario actual del perfil.");
          account={...account,code:result.code};
          rememberLink(id,account);
        }
        if (result.token) session.tokens.set(id, result.token);
        else session.tokens.delete(id);
        if (action !== "unlock") await pullRoster(account);
        selected = id;
      }
      if (action === "refresh" || action === "unlock") {
        try {
          await pullRoster(account);
          const id = selected ?? (typeof body.profileId === "string" ? body.profileId : undefined);
          if (id && cloudProfileFlags(id).cloud) await syncProfile(account, id);
          if (action === "refresh") {
            const pending = db().prepare(`SELECT DISTINCT substr(namespace,instr(namespace,':')+1) AS profile
              FROM cloud_outbox LIMIT 20`).all();
            const other = pending.map(row => String(row.profile))
              .find(otherId => otherId !== id && !cloudProfileFlags(otherId).needsPin);
            const otherLink=other&&profileLink(other);
            if (other&&otherLink) await syncProfile(otherLink, other);
          }
          session.lastSync = Date.now();
          session.error = undefined;
        } catch (error) { session.error = (error as Error).message; }
      }
      if (action === "share") return { code: `prisma1.${Buffer.from(JSON.stringify(link)).toString("base64url")}` };
    }
    return { connected: !!link, configured: !!environmentConfig(), selected, lastSync: session.lastSync,
      error: selected ? undefined : session.error, profiles: await decorateProfiles() };
  });
}
