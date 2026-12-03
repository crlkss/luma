import assert from "node:assert/strict";
import {test} from "node:test";
import {contract} from "../lib/http-source.cjs";
import {open} from "../lib/http-health.cjs";
import {createSourceLookupCache} from "../lib/source-lookup-cache";
import type {ResolveRequest} from "../lib/luma/connect";
import type {ProviderConfig, Source} from "../lib/types";

const provider:ProviderConfig = {id:"demo", url:"https://example.invalid/demo", kind:"stremio", name:"Demo", priority:5, enabled:true};
const request:ResolveRequest = {key:"tv:23:3:1", type:"tv", season:3, episode:1};
const source = (expiresAt?:number):Source => {
  const url = "https://example.invalid/episode.mkv";
  return {id:"episode", name:"1080p", url, http:contract(url, provider.id, {expiresAt}), provider:provider.name, priority:5, kind:"http", quality:1080};
};

test("reuses recent results within the exact provider configuration and episode", () => {
  let now = new Date("2026-12-02T00:00Z").getTime();
  const index = createSourceLookupCache(() => now);
  const ready = source();
  index.write(provider, request, [ready]);
  assert.deepEqual(index.read(provider, request), {sources:[ready], fresh:true});
  assert.equal(index.read({...provider, url:provider.url+"/another"}, request), undefined);
  assert.equal(index.read(provider, {...request, key:"tv:23:3:2", episode:2}), undefined);
  assert.equal(index.read(provider, {...request, preferredLanguage:"es-419"}), undefined);
  now += 13_000;
  assert.equal(index.read(provider, request)?.fresh, false);
  now += 33_000;
  assert.equal(index.read(provider, request), undefined);
});

test("expired signed links trigger a refresh even when another cached source remains usable", () => {
  let now = new Date("2026-12-02T00:00Z").getTime();
  const index = createSourceLookupCache(() => now);
  const ready = source();
  index.write(provider, request, [ready, source(now+7000)]);
  now += 3000;
  assert.deepEqual(index.read(provider, request), {sources:[ready], fresh:false});
  index.write(provider, request, []);
  assert.equal(index.read(provider, request), undefined);
});

test("local playback index keeps the start time per provider and exact episode", () => {
  let now = Date.now();
  const health = open(":memory:", {now:() => now});
  try {
    const ready = source();
    health.recordFrame(request.key, ready, 1800);
    health.recordFrame(request.key, ready, 1000);
    assert.equal(health.firstFrame(request.key, ready), 1400);
    assert.equal(health.firstFrame("tv:23:3:2", ready), undefined);
    for (const ms of [300, 275, 325]) health.metric(provider.id, "search", {ms});
    assert.equal(health.searchTimes().get(provider.id), 300);
    now += 8*86400000;
    assert.equal(health.firstFrame(request.key, ready), undefined);
  } finally {health.close();}
});
