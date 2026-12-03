import {open as openHttpHealth, type HttpHealth} from "./http-health.cjs";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {initializeCloudStorage} from "./cloud-storage";
import {sqliteMetadataCache} from "./luma/sqlite-cache";
const state=globalThis as unknown as {multiversoLocalDb?:DatabaseSync; httpHealth?:HttpHealth; metadataCache?:{database:DatabaseSync;value:ReturnType<typeof sqliteMetadataCache>}};
export function db(){
 if(!state.multiversoLocalDb){
  const directory=process.env.MULTIVERSO_DATA_DIR||path.join(process.cwd(),"data");mkdirSync(directory,{recursive:true});
  const database=new DatabaseSync(path.join(directory,"multiverso.sqlite"));
  database.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS documents(namespace TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(namespace,id)); CREATE TABLE IF NOT EXISTS metadata_cache(key TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at INTEGER NOT NULL);");
  initializeCloudStorage(database);
  state.multiversoLocalDb=database;
 }
 return state.multiversoLocalDb;
}
export async function ready(){db();}
export function providerHealth(){
 try{
   return state.httpHealth??=openHttpHealth(path.join(process.env.MULTIVERSO_DATA_DIR||path.join(process.cwd(),"data"),"multiverso.sqlite"));
 }catch{return undefined;}
}
export async function list<T>(ns:string):Promise<T[]>{return db().prepare("SELECT data FROM documents WHERE namespace=? ORDER BY updated_at").all(ns).map(row=>JSON.parse(String(row.data)));}
export async function put(ns:string,id:string,data:unknown){db().prepare("INSERT INTO documents(namespace,id,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(namespace,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at").run(ns,id,JSON.stringify(data),Date.now());}
export async function remove(ns:string,id:string){db().prepare("DELETE FROM documents WHERE namespace=? AND id=?").run(ns,id);}
function metadataCache(){
 const database=db();
 if(state.metadataCache?.database!==database)state.metadataCache={database,value:sqliteMetadataCache(database)};
 return state.metadataCache.value;
}
export async function invalidateCache(){metadataCache().clear();}
export async function cached<T>(key:string,fn:()=>Promise<T>,seconds=21600,shared=true):Promise<T>{
 return metadataCache().get(key,fn,seconds,shared);
}

export function deleteProfile(id:string){
 const database=db();
 database.exec("BEGIN IMMEDIATE");
 try{
  const count=database.prepare("SELECT COUNT(*) AS n FROM documents WHERE namespace='profiles'").get();
  if(Number(count?.n)<=1)throw new Error("Conserva al menos un perfil.");
  database.prepare("DELETE FROM documents WHERE (namespace='profiles' AND id=?) OR namespace IN (?,?,?)")
   .run(id,`watchlist:${id}`,`progress:${id}`,`watchnotes:${id}`);
  database.exec("COMMIT");
 }catch(error){
  database.exec("ROLLBACK");
  throw error;
 }
}

export function deleteProgress(profile:string,scope:string,key:string){
 const namespace=`progress:${profile}`;
 db().prepare(`DELETE FROM documents WHERE namespace=? AND (
   id=? OR (id=? AND COALESCE(json_extract(data,'$.platform'),json_extract(data,'$.media.platform'),'library')=?)
 )`).run(namespace,`${scope}:${key}`,key,scope);
}

export function deleteSeriesProgress(profile:string,id:number){
 db().prepare(`DELETE FROM documents WHERE namespace=?
   AND json_extract(data,'$.media.type')='tv'
   AND json_extract(data,'$.media.id')=?`).run(`progress:${profile}`,id);
}
