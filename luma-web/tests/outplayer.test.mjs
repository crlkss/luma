import {test} from "node:test";
import assert from "node:assert/strict";
import {externalPlayerLink} from "../external-player.ts";
import {externalCallbackUrl,parseExternalReturn} from "../external-session.ts";
const id="12345678-1234-1234-1234-123456789abc";
const session={id,profile:"profile",key:"tv:12:2:3",player:"outplayer",created:Date.now(),duration:1800,media:{id:12,type:"tv",title:"Fixture",overview:"",poster:"",backdrop:"",year:"2024",rating:8}};
test("Outplayer handoff preserves filename, resume, subtitle and callbacks",()=>{
 const callback=externalCallbackUrl(session,"success","https://example.org/luma/");
 const url=new URL(externalPlayerLink("outplayer","https://media.example.org/test.mkv?x=1","Fixture",135.8,{filename:"Fixture.S02E03",subtitle:"https://media.example.org/sub.srt",returnUrl:callback}));
 assert.equal(url.protocol,"outplayer:");assert.equal(url.searchParams.get("position"),"135");assert.equal(url.searchParams.get("filename"),"Fixture.S02E03.mkv");assert.equal(url.searchParams.get("subtitle"),"https://media.example.org/sub.srt");assert.equal(url.searchParams.get("x-success"),callback);
 assert.match(callback,/#lumaExternal=/);assert.ok(!callback.includes("media.example.org"));
});
test("a valid return only records real, bounded playback position for the original profile",()=>{
 const address=externalCallbackUrl(session,"success","https://example.org/luma/");
 const lookup=key=>key===id?session:undefined;
 const result=parseExternalReturn(address+"&position=145&duration=1800",lookup);
 assert.equal(result.record.seconds,145);assert.equal(result.record.season,2);assert.equal(result.record.episode,3);assert.equal(result.session.profile,"profile");
 assert.equal(parseExternalReturn(address+"&position=999999",lookup).record,undefined);
 assert.equal(parseExternalReturn(address+"&duration=1800",lookup).record,undefined);
 assert.equal(parseExternalReturn(address,()=>undefined),undefined);
 assert.equal(parseExternalReturn(externalCallbackUrl(session,"error","https://example.org/luma/")+"&position=145",lookup).record,undefined);
});


test("installed Luma returns through webapp scheme instead of Safari",()=>{
 const callback=externalCallbackUrl(session,"success","https://crlkss.github.io/luma/",true);
 const url=new URL(callback);
 assert.equal(url.protocol,"webapp:");
 assert.equal(url.host,"crlkss.github.io");
 assert.equal(url.pathname,"/luma/");
 const player=new URL(externalPlayerLink("outplayer","https://media.example.org/fixture.mkv","Fixture",0,{returnUrl:callback}));
 assert.equal(player.searchParams.get("x-success"),callback);
 const result=parseExternalReturn(callback+"&position=20&duration=1800",key=>key===id?session:undefined);
 assert.equal(result.record.seconds,20);
});
