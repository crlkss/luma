import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import { cloudAction, cloudProfileFlags, requireProfile } from "../lib/profile-cloud";
import { list, put, remove } from "../lib/db";
import { partyTitle } from "../lib/luma/together";

async function verify() {
  const dbUrl = process.env.PRISMA_FAMILY_TEST_DATABASE;
  if (!dbUrl) throw new Error("Start the isolated test database and apply supabase/prisma-family.sql first.");
  const admin = new Client({ connectionString: dbUrl });
  await admin.connect();
  const originalFetch = globalThis.fetch;
  const first = mkdtempSync(path.join(tmpdir(), "prisma-family-a-"));
  const second = mkdtempSync(path.join(tmpdir(), "prisma-family-b-"));
  const state = globalThis as unknown as {
    multiversoLocalDb?: DatabaseSync;
    prismaFamily: { tokens: Map<string,string> };
  };
  const switchDevice = (directory: string) => {
    state.multiversoLocalDb?.close();
    state.multiversoLocalDb = undefined;
    state.prismaFamily.tokens.clear();
    process.env.MULTIVERSO_DATA_DIR = directory;
  };
  const fakeProject = { url: "https://fixture.supabase.co", key: "sb_publishable_fixture" };
  const call = async (request: object) => {
    const result = await admin.query("SELECT public.prisma_family_sync($1) AS state", [request]);
    return result.rows[0].state;
  };
  await admin.query("SET ROLE anon");
  globalThis.fetch = async (url, init) => {
    assert.equal(url, fakeProject.url + "/rest/v1/rpc/prisma_family_sync");
    try { return Response.json(await call(JSON.parse(String(init?.body)).request)); }
    catch (error) { console.error(error); return Response.json({}, { status: 400 }); }
  };
  try {
    switchDevice(first);
    await put("profiles", "default", { id: "default", name: "Perfil existente", color: "#565d80" });
    await put("progress:default", "library:tv:8:1:2", { seconds: 71 });
    await put("watchlist:default", "movie:20", { title: "Prueba" });
    await put("watchnotes:default", "movie:20", { note: "Mi reseña", rating: 9.5 });
    await put("providers", "fixture", { url: "private fixture credential" });
    await cloudAction({ action: "create", ...fakeProject });
    const created = await cloudAction({ action: "add", localId: "default", pin: "0124" });
    assert.equal(created.error, undefined);
    assert.ok(created.selected);
    const id = created.selected;
    const { code: invite } = await cloudAction({ action: "share" });
    assert.ok(invite);
    const { code } = JSON.parse(Buffer.from(invite.slice(8), "base64url").toString());
    assert.ok((await call({ action: "sync", code, profileId: id, cursor: 0, changes: [] })).locked);
    const otherGroup = await call({ action: "create" });
    assert.ok((await call({ action: "unlock", code: otherGroup.code, profileId: id, pin: "0124" })).error);
    await assert.rejects(admin.query("SELECT * FROM prisma_private.profiles"), /permission denied/);

    switchDevice(second);
    const joined = await cloudAction({ action: "join", code: invite });
    assert.equal(joined.profiles?.find(profile => profile.id === id)?.name, "Perfil existente");
    assert.throws(() => requireProfile(id), /PIN/);
    await assert.rejects(cloudAction({ action: "unlock", profileId: id, pin: "1240" }), /PIN/);
    await cloudAction({ action: "unlock", profileId: id, pin: "0124" });
    assert.equal(cloudProfileFlags(id).needsPin, false);
    assert.deepEqual(await list(`progress:${id}`), [{ seconds: 71 }]);
    assert.deepEqual(await list(`watchnotes:${id}`), [{ note: "Mi reseña", rating: 9.5 }]);
    assert.deepEqual(await list(`watchlist:${id}`), [{ title: "Prueba" }]);
    assert.deepEqual(await list("providers"), []);
    await put(`progress:${id}`, "library:tv:8:1:2", { seconds: 149 });
    await remove(`watchlist:${id}`, "movie:20");
    await cloudAction({ action: "refresh", profileId: id });
    await cloudAction({ action: "pin", profileId: id, pin: "" });

    switchDevice(first);
    await cloudAction({ action: "refresh", profileId: id });
    assert.equal(cloudProfileFlags(id).locked, false);
    assert.deepEqual(await list(`progress:${id}`), [{ seconds: 149 }]);
    assert.deepEqual(await list(`watchlist:${id}`), []);
    assert.deepEqual(await list("watchlist:default"), [{ title: "Prueba" }]);

    const old = await call({ action: "sync", code, profileId: id, cursor: 0, changes: [{
      kind: "progress", id: "library:tv:8:1:2", authoredAt: 1, data: '{"seconds":1}',
    }] });
    assert.ok(old.changes.some((change: { data: string }) => change.data === '{"seconds":149}'));

    // Independent invite, clock update and playback read through the same RPC used by Supabase.
    const host = randomUUID(), guest = randomUUID();
    for (const profileId of [host, guest]) {
      const added = await call({action:"add",code,profileId,profile:{name:"Perfil de sala",color:"#565d80"},pin:"4950"});
      assert.equal(added.error, undefined);
    }
    const {token:hostToken}=await call({action:"unlock",code,profileId:host,pin:"4950"});
    const {token:guestToken}=await call({action:"unlock",code,profileId:guest,pin:"4950"});
    assert.ok(hostToken&&guestToken);
    const asHost=(action:string,values:object={})=>call({action,code,profileId:host,token:hostToken,...values});
    const asGuest=(action:string,values:object={})=>call({action,code,profileId:guest,token:guestToken,...values});
    const selected=partyTitle({id:8,type:"tv",title:"Prueba",year:"2020",rating:8,overview:"",poster:"",backdrop:""},
      {id:42,season_number:3,episode_number:9,name:"Luna roja",overview:"",still_path:null});
    const playKey="tv:8:3:9";
    const createdParty=await asHost("party-create",selected);
    assert.equal(createdParty.parties[0].playKey,playKey);
    assert.equal((await asGuest("party-list")).parties[0].accepted,true);
    assert.equal((await asGuest("party-list")).parties[0].media.playbackEpisode.name,"Luna roja");
    const outsider = randomUUID();
    const outsiderHandle="outside_"+outsider.slice(0,8);
    const outside=await call({action:"register",profileId:outsider,
      handle:outsiderHandle,profile:{name:"Perfil independiente",color:"#565d80"},pin:"4950"});
    assert.ok(outside.token);
    const signedIn=await cloudAction({action:"login",handle:outsiderHandle,pin:"4950"});
    assert.equal(signedIn.selected,outsider);
    assert.ok(signedIn.profiles?.some(profile=>profile.id===id));
    assert.deepEqual(await list(`progress:${id}`),[{seconds:149}]);
    await put(`progress:${outsider}`,"tv:77:1:1",{seconds:21});
    await cloudAction({action:"refresh",profileId:outsider});
    switchDevice(first);
    await cloudAction({action:"unlock",profileId:id,pin:""});
    assert.deepEqual(await list(`progress:${id}`),[{seconds:149}]);
    await cloudAction({action:"unlock",profileId:outsider,pin:"4950"});
    assert.deepEqual(await list(`progress:${outsider}`),[{seconds:21}]);
    const asOutsider=(action:string,values:object={})=>call({action,code:outside.code,profileId:outsider,token:outside.token,...values});
    assert.equal((await asOutsider("party-list")).parties[0].playKey,playKey);
    assert.ok((await asHost("social-directory")).users.some((person:{id:string})=>person.id===outsider));
    const {group}=await asHost("social-create",{name:"Amigos"});
    assert.ok(group);
    assert.match((await asOutsider("social-chat",{group})).error,/Acepta/);
    assert.equal((await asHost("social-invite",{group,person:outsider})).ok,true);
    assert.equal((await asOutsider("social-list")).groups[0].accepted,false);
    await asOutsider("social-accept",{group});
    assert.match((await asGuest("social-chat",{group})).error,/Acepta/);
    const firstMessage=(await asHost("social-send",{group,text:"Veamos el episodio",episode:{key:playKey,title:"Prueba",name:"Luna roja"}})).messages[0];
    const thread=(await asOutsider("social-send",{group,text:"Va",reply:firstMessage.id})).messages;
    assert.equal(thread[0].episode.key,playKey);
    assert.equal(thread[1].quote,"Veamos el episodio");
    await asOutsider("social-leave",{group});
    assert.deepEqual((await asOutsider("social-list")).groups,[]);
    const timings=[];
    for (let seconds=40;seconds<52;seconds++) {
      const begin=performance.now();
      await asHost("party-state",{playKey,seconds,paused:false});
      const room=(await asGuest("party-list")).parties[0];
      timings.push(Number((performance.now()-begin).toFixed(2)));
      assert.equal(room.seconds,seconds);
      assert.ok(room.serverTime>=room.updatedAt);
    }
    await asHost("party-end");
    assert.deepEqual((await asGuest("party-list")).parties,[]);
    console.log("LUMA_PARTY_FIXTURE",JSON.stringify(timings));

    const another = randomUUID();
    await call({ action: "add", code, profileId: another, profile: { name: "Segundo perfil", color: "#565d80" }, pin: "7732" });
    for (let attempt = 0; attempt < 5; attempt++) assert.match((await call({
      action: "unlock", code, profileId: another, pin: "7777",
    })).error, /no es correcto/);
    assert.match((await call({ action: "unlock", code, profileId: another, pin: "7732" })).error, /Demasiados/);
    console.log("Perfil, PIN, aislamiento, sincronización y borrado validados en dos bases locales.");
  } finally {
    globalThis.fetch = originalFetch;
    switchDevice(first);
    await admin.end();
    for (const directory of [first, second]) rmSync(directory, { recursive: true, force: true });
  }
}

void verify().catch(error => { console.error(error); process.exitCode = 1; });
