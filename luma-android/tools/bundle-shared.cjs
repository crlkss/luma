const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(process.argv[2]);
const out = path.resolve(process.argv[3]);
const resolve = name => require.resolve(name,{paths:[root]});
const esbuild = require(resolve("esbuild"));
fs.mkdirSync(out,{recursive:true});
const presetSource = fs.readFileSync(path.join(root,"lib/default-providers.ts"),"utf8")
    .replace(/^import \{ list \} from "\.\/db";\r?\n/m,"")
    .split("export async function getProviders")[0];
const presets = esbuild.buildSync({
    stdin:{contents:presetSource,resolveDir:path.join(root,"lib"),loader:"ts"},
    write:false,bundle:true,platform:"node",format:"cjs",
});
const presetModule = { exports:{} };
new Function("module","exports",presets.outputFiles[0].text)(presetModule,presetModule.exports);
fs.writeFileSync(path.join(out,"provider-presets.json"),JSON.stringify(presetModule.exports.defaultProviders));
fs.copyFileSync(path.join(root,"media-library/index.json"),path.join(out,"media-library.json"));
const demo = esbuild.buildSync({
    entryPoints:[path.join(root,"lib/demo.ts")],
    write:false,bundle:true,platform:"node",format:"cjs",
});
const demoModule = { exports:{} };
new Function("module","exports",demo.outputFiles[0].text)(demoModule,demoModule.exports);
fs.writeFileSync(path.join(out,"catalog-samples.json"),JSON.stringify(demoModule.exports.demo));
esbuild.build({
    entryPoints:[path.join(__dirname,"shared-entry.ts")],
    outfile:path.join(out,"luma-shared.js"),
    write:false, bundle:true, platform:"browser", target:"es2016", supported:{"regexp-unicode-property-escapes":false},
    plugins:[{name:"desktop-source",setup(build) {
        build.onResolve({ filter: /^zod$/ }, () => ({path:"zod-mobile",namespace:"luma-bundle"}));
        build.onLoad({ filter: /^zod-mobile$/, namespace:"luma-bundle" }, () => ({
            resolveDir:root,
            contents:'import {object,string,number,array,literal,enum as enumeration,coerce,config} from "zod/v4"; config({jitless:true}); export const z={object,string,number,array,literal,enum:enumeration,coerce};',
        }));
        build.onResolve({filter:/^@desktop\//},args=>build.resolve(path.join(root,"lib",args.path.slice(9)),{
            resolveDir:root,kind:"import-statement",
        }));
    }}],
}).then(result => {
    const syntax = require("@babel/core").transformSync(result.outputFiles[0].text,{
        presets: [[require("@babel/preset-env"),{ targets:{ ie:"11" },modules:false }]],
        babelrc:false,configFile:false,comments:false,compact:true,
    });
    fs.writeFileSync(path.join(out,"luma-shared.js"),fs.readFileSync(path.join(__dirname,"runtime-shims.js"),"utf8")+"\n"+syntax.code);
}).catch(error=>{console.error(error);process.exitCode=1;});





