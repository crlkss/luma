import {test} from "node:test";
import assert from "node:assert/strict";
import {privateAddress} from "../lib/provider-network";
import {providerJson} from "../lib/security";
import {localRequest} from "../lib/luma/local-request";
import {readLimitedJson,readLimitedText} from "../lib/luma/request-body";
import {providerMap} from "../lib/luma/provider-sync";
import {redactDiagnostic} from "../components/player/usePlaybackDiagnosis";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const require=createRequire(import.meta.url);
const electronSecurity=require("../desktop/app/luma/security.cjs");

test("nonpublic and special IP ranges fail closed",()=>{
 for(const address of ["127.0.0.1","100.64.1.1","192.0.2.1","198.18.0.1","224.0.0.1","240.0.0.1","::1","::ffff:127.0.0.1","::ffff:7f00:1","fc00::1","fe80::1","ff00::1","2001:db8::1","garbage"])assert.equal(privateAddress(address),true,address);
 for(const address of ["1.1.1.1","8.8.8.8","2606:4700:4700::1111"])assert.equal(privateAddress(address),false,address);
});
test("local API rejects forged hosts and cross-site origins",()=>{
 const url="http://127.0.0.1:3002/api/state";
 assert.doesNotThrow(()=>localRequest(new Request(url,{headers:{origin:"http://127.0.0.1:3002"}})));
 for(const headers of [{host:"127.0.0.1@evil.test"},{origin:"https://evil.test"},{"sec-fetch-site":"cross-site"},{"x-forwarded-host":"evil.test"}])assert.throws(()=>localRequest(new Request(url,{headers:Object.entries(headers).filter((entry):entry is [string,string]=>typeof entry[1]==="string")})));
 assert.throws(()=>localRequest(new Request("https://evil.test/api/state",{headers:{host:"localhost"}})));
});
test("limits chunked payloads by bytes before parsing",async()=>{
 assert.deepEqual(await readLimitedJson(new Request("http://localhost",{method:"POST",body:'{"a":1}'}),7),{a:1});
 const body=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode("ñññ"));controller.close();}});
 await assert.rejects(readLimitedText(new Response(body),5),/demasiado grande/);
 await assert.rejects(readLimitedText(new Response("x",{headers:{"content-length":"500"}}),5),/demasiado grande/);
});
test("provider redirects cannot request a private destination and fetch uses pinned dispatcher",async()=>{
 const old=globalThis.fetch;let attempted=0;
 globalThis.fetch=async(input,options)=>{const u=new URL(String(input));if(u.hostname==="cloudflare-dns.com")return Response.json({Answer:[{type:1,data:"1.1.1.1"}]});
  attempted++;assert.equal(options?.redirect,"manual");assert.ok((options as RequestInit&{dispatcher?:unknown})?.dispatcher);return new Response(null,{status:302,headers:{location:"https://127.0.0.1/private"}});};
 try{await assert.rejects(providerJson("https://torrentio.strem.fun/manifest.json"));assert.equal(attempted,1);}finally{globalThis.fetch=old;}
});
test("IPC rejects child frames and credential-bearing external links",()=>{
 const contents={};const origin="http://127.0.0.1:3002";const top={sender:contents,senderFrame:{url:origin,parent:null}};
 assert.doesNotThrow(()=>electronSecurity.assertTrustedFrame(top,contents,origin));
 assert.throws(()=>electronSecurity.assertTrustedFrame({...top,senderFrame:{url:origin,parent:{}}},contents,origin));
 assert.throws(()=>electronSecurity.assertTrustedFrame(top,{},origin));
 assert.equal(electronSecurity.externalUrl("https://user:pass@example.com"),undefined);
 assert.equal(electronSecurity.externalUrl("file:///C:/secret"),undefined);
});
test("malformed synchronized records and diagnostic credentials are discarded",()=>{
 assert.deepEqual(providerMap([null as never,{id:"x"} as never]),{});
 const record={id:"943f5671-9627-433f-87db-1f11b8bb4197",kind:"stremio" as const,name:"Test",url:"https://example.com/secret/manifest.json",enabled:true,priority:99};
 assert.deepEqual(providerMap([record]),{});
 const report=redactDiagnostic("https://example.com/hidden?token=123 Bearer abcdef token=54321");
 assert.ok(!/hidden|123|abcdef|54321/.test(report));assert.match(report,/example.com/);
});


test("the patched HTML parser preserves Nuvio selection and mutation inside the bundle",()=>{
 const context:any={};runInNewContext(readFileSync(new URL("../lib/luma/generated/nuvio-html.js",import.meta.url),"utf8"),context);
 const $=context.__nuvioHtml.load('<main><a href="/a">Uno</a><a href="/b">Dos</a></main>');
 assert.equal($("main a:first").attr("href"),"/a");assert.equal($("main a").last().text(),"Dos");
 $("main").append('<a href="/c">Tres</a>');assert.equal($("main a").length,3);
});
