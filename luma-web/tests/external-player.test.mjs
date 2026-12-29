import {test} from "node:test";
import assert from "node:assert/strict";
import {externalPlayerLink,isAppleMobile} from "../external-player.ts";
const url="https://media.example.org/v1/media/"+"a".repeat(48)+"/index.m3u8";
test("iOS links use an opaque gateway lease and preserve Infuse resume",()=>{
 const infuse=new URL(externalPlayerLink("infuse",url,"Test & title",78.4));
 assert.equal(infuse.protocol,"infuse:");assert.equal(infuse.searchParams.get("url"),url);assert.equal(infuse.searchParams.get("position"),"78");
 const vlc=new URL(externalPlayerLink("vlc",url,"Fixture",0));assert.equal(vlc.protocol,"vlc-x-callback:");assert.equal(vlc.searchParams.get("url"),url);
 for(const invalid of [url.replace("https:","http:"),url+"?token=secret", "https://media.example.org/raw"])assert.throws(()=>externalPlayerLink("vlc",invalid,"Fixture",0));
 assert.equal(isAppleMobile("iPhone","iPhone",5),true);assert.equal(isAppleMobile("Macintosh","MacIntel",5),true);assert.equal(isAppleMobile("Macintosh","MacIntel",0),false);
});
