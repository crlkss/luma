import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {sqliteMetadataCache} from "../lib/luma/sqlite-cache";
import {partyCorrection,type Party} from "../lib/luma/together";
import {createExtensionRegistry} from "../lib/luma/sdk";

test("metadata cache merges concurrent misses and cannot repopulate after a clear",async()=>{
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE metadata_cache(key TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at INTEGER NOT NULL)");
    db.exec("INSERT INTO metadata_cache VALUES ('expired','1',0)");
    const cache = sqliteMetadataCache(db);
    let loads = 0;
    const tasks = Array.from({length:16},()=>cache.get("same",async()=>++loads,60));
    assert.deepEqual(await Promise.all(tasks),Array(16).fill(1));
    assert.equal(db.prepare("SELECT count(*) AS n FROM metadata_cache").get()?.n,1);
    let release!: (value:number)=>void;
    const pending=new Promise<number>(resolve=>{release=resolve;});
    const old=cache.get("old",()=>pending,60);
    const failure=cache.get("failure",async()=>{throw Error("offline");},60);
    await assert.rejects(failure,/offline/);
    assert.equal(await cache.get("failure",async()=>3,60),3);
    const unshared=await Promise.all([9,10].map(v=>cache.get("parallel",async()=>v,60,false)));
    assert.deepEqual(unshared,[9,10]);
    cache.clear();
    assert.equal(await cache.get("old",async()=>5,60),5);
    release(2);
    assert.equal(await old,2);
    assert.equal(await cache.get("old",async()=>7,60),5);
  } finally { db.close(); }
});

test("party clock corrects initial drift and ignores small heartbeat jitter",()=>{
  const room = {seconds:100,paused:false,updatedAt:1000,serverTime:1100} as Party;
  assert.deepEqual(partyCorrection(room,{seconds:99,paused:false},100,true),{seconds:100.2,paused:false});
  assert.equal(partyCorrection(room,{seconds:99,paused:false},100,false),undefined);
  assert.deepEqual(partyCorrection(room,{seconds:70,paused:false},100,false),{seconds:100.2,paused:false});
  assert.deepEqual(partyCorrection(room,{seconds:110,paused:false},15500,false),{seconds:115,paused:true});
  const paused={...room,paused:true};
  assert.deepEqual(partyCorrection(paused,{seconds:100.05,paused:false},2200,false),{seconds:100,paused:true});
  assert.deepEqual(partyCorrection(paused,{seconds:99.68,paused:true},2200,false),{seconds:100,paused:true});
  assert.deepEqual(partyCorrection(room,{seconds:100,paused:true},200,false),{seconds:100.3,paused:false});
});

test("extension registry validates scope, data, cancellation and busy slots",async()=>{
  const sdk=createExtensionRegistry(new Map([["demo",new Set(["metadata"] as const)]]));
  const manifest={id:"demo",capability:"metadata",version:1} as const;
  assert.throws(()=>sdk.register({...manifest,id:"unknown"},async()=>null));
  let calls=0;
  let finish!:()=>void;
  sdk.register(manifest,async({mediaKey})=>{
    calls++;
    await new Promise<void>(resolve=>{finish=resolve;});
    return {key:mediaKey,title:"Ficha"};
  });
  assert.throws(()=>sdk.register(manifest,async()=>null));
  assert.deepEqual(await sdk.invoke("demo","metadata",{}),{ok:false,reason:"invalid-input"});
  const abort=new AbortController();
  const cancelled=sdk.invoke("demo","metadata",{mediaKey:"tv:1"},abort.signal);
  await Promise.resolve();
  assert.equal(calls,1);
  abort.abort();
  assert.deepEqual(await cancelled,{ok:false,reason:"cancelled"});
  assert.deepEqual(await sdk.invoke("demo","metadata",{mediaKey:"tv:1"}),{ok:false,reason:"busy"});
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  const success=sdk.invoke("demo","metadata",{mediaKey:"tv:2"});
  await Promise.resolve();
  finish();
  assert.deepEqual(await success,{ok:true,value:{key:"tv:2",title:"Ficha"}});
});
