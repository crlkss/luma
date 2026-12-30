import "../luma-web/generate-release-notes.mjs";
import {defineConfig,loadEnv} from "vite";
import path from "node:path";
import fs from "node:fs";
const desktop = path.resolve(process.env.LUMA_DESKTOP_SOURCE || "../multiverso-local");
const css = [...fs.readFileSync(path.join(desktop,"app/layout.tsx"),"utf8").matchAll(/^import "(\.\/[^"]+\.css)";/gm)]
    .map(match => path.resolve(desktop,"app",match[1]));
export default defineConfig({
    define:{"process.env.NEXT_PUBLIC_LUMA_GIPHY_KEY":JSON.stringify(loadEnv("production",desktop,"NEXT_PUBLIC_LUMA_GIPHY_KEY").NEXT_PUBLIC_LUMA_GIPHY_KEY||"")},
    root:"web",
    base:"/",
    publicDir:path.join(desktop,"public"),
    resolve:{alias:{"@":desktop},dedupe:["react","react-dom"]},
    css:{postcss:{plugins:[]}},
    esbuild:{jsx:"automatic"},
    plugins:[{name:"luma-desktop-styles",enforce:"pre",resolveId(id,importer){if(id==="./Playback"&&importer?.replaceAll("\\","/").endsWith("/components/Studio.tsx"))return path.resolve("web/AndroidPlayer.tsx");if(id==="virtual:desktop-css")return "\0"+id;},
        load(id){if(id==="\0virtual:desktop-css")return css.map(file=>"import "+JSON.stringify(file.replaceAll("\\","/"))+";").join("\n");}}],
    build:{target:"chrome70",outDir:process.env.LUMA_WEB_OUT,emptyOutDir:true,
        commonjsOptions:{include:[/node_modules/,/\.cjs$/]}},
});


