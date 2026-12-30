import "./generate-release-notes.mjs";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {defineConfig,loadEnv} from "../luma-android/node_modules/vite/dist/node/index.js";
import {catalogSnapshot} from "./catalog-snapshot.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const shared = path.resolve(root, "../multiverso-local");
const android = path.resolve(root, "../luma-android/web");
const sharedStyles = [...fs.readFileSync(path.join(shared, "app/layout.tsx"), "utf8")
  .matchAll(/^import "(\.\/[^"]+\.css)";/gm)].map(([,file]) => path.join(shared, "app", file));
const base = process.env.LUMA_WEB_BASE || "/luma/";

export default defineConfig({
  root, base,
  publicDir: path.join(shared, "public"),
  resolve: {alias: {"@": shared,react:path.join(shared,"node_modules/react"),"react-dom":path.join(shared,"node_modules/react-dom"),"lucide-react":path.join(shared,"node_modules/lucide-react")}, dedupe: ["react", "react-dom"]},
  esbuild: {jsx: "automatic"},
  css: {postcss: {plugins: []}},
  define: {"process.env.NEXT_PUBLIC_LUMA_GIPHY_KEY":JSON.stringify(loadEnv("production",shared,"NEXT_PUBLIC_LUMA_GIPHY_KEY").NEXT_PUBLIC_LUMA_GIPHY_KEY||""),
    __LUMA_MEDIA_GATEWAY__:JSON.stringify(process.env.LUMA_WEB_MEDIA_GATEWAY??"")},
  server: {fs: {allow: [path.resolve(root,"..")]}},
  plugins: [{
    name: "luma-shared-interface",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === "virtual:luma-mobile-styles") return "\0"+id;
      if (id === "./Playback" && importer?.replaceAll("\\", "/").endsWith("/components/Studio.tsx"))
        return path.join(root,"WebPlayback.tsx");
    },
    load(id) {
      if (id === "\0virtual:luma-mobile-styles")
        return [path.join(shared,"node_modules/video.js/dist/video-js.css"),...sharedStyles,path.join(android,"android.css")].map(file => "import "+JSON.stringify(file)+";").join("\n");
    },
    transform(code, id) {
      if (id.includes("/android.css") || id.includes("\\android.css"))
        return code.replaceAll(".luma-android", ".luma-web");
      if (base === "/" || !id.replaceAll("\\","/").includes("/components/")) return;
      // Shared Android assets use paths rooted at the app. Scope them to the PWA on Pages.
      return code.replace(/(["`])\/(?=references\/|home-logos\/|prisma-mark\.svg|luma-wide\.svg)/g, "$1"+base);
    },
  },{
    name: "luma-installable-shell",
    apply: "build",
    async generateBundle(_options,bundle) {
      const snapshot = await catalogSnapshot();
      this.emitFile({type:"asset",fileName:"catalog-snapshot.json",source:JSON.stringify(snapshot)});
      for (const file of ["manifest.webmanifest","icon-192.png","icon-512.png","apple-touch-icon.png"])
        this.emitFile({type:"asset",fileName:file,source:fs.readFileSync(path.join(root,file))});
      this.emitFile({type:"asset",fileName:".nojekyll",source:""});
      this.emitFile({type:"asset",fileName:"licenses/hls.js.txt",
        source:fs.readFileSync(path.join(root,"node_modules/hls.js/LICENSE"),"utf8")});
      this.emitFile({type:"asset",fileName:"licenses/mediabunny.txt",
        source:"Mediabunny 1.66.7 · https://github.com/Vanilagy/mediabunny/tree/v1.66.7\n\n"+
          fs.readFileSync(path.join(root,"node_modules/mediabunny/LICENSE"),"utf8")});
      const extensions=["ac3","dts","truehd","aac-encoder"];
      for(const name of extensions){
        const dir=path.join(root,"node_modules/@mediabunny",name);
        this.emitFile({type:"asset",fileName:`licenses/mediabunny-${name}.txt`,
          source:`Mediabunny ${name} 1.66.7 · https://github.com/Vanilagy/mediabunny/tree/v1.66.7/packages/${name}\n\n`+
            ["LICENSE","licenses/ffmpeg/LICENSE.md","licenses/ffmpeg/COPYING.LGPLv2.1"]
              .map(file=>fs.readFileSync(path.join(dir,file),"utf8").split(/\r?\n/).map(line=>line.trimEnd()).join("\n")).join("\n\n")});
      }
      const files = Object.keys(bundle).filter(name => !name.endsWith(".map")&&!name.startsWith(".")&&
        !/^assets\/(hls-playback|remux-matroska|compatibility-audio|mediabunny-(ac3|dts|truehd|aac-encoder))-/.test(name)).sort();
      const essential=new Set(["index.html","prisma-mark.svg"]);
      const addEntry=file=>{
        if(essential.has(file))return;
        essential.add(file);
        const chunk=bundle[file];
        if(chunk?.type==="chunk")for(const dependency of chunk.imports)addEntry(dependency);
      };
      for(const [file,asset] of Object.entries(bundle)){
        if((asset.type==="chunk"&&asset.isEntry)||file.endsWith(".css"))addEntry(file);
      }
      const shell=["./",...essential].filter(file=>file!=="index.html");
      const worker = fs.readFileSync(path.join(root,"service-worker.js"),"utf8");
      const version = createHash("sha256").update(worker).update(JSON.stringify(files))
        .update(JSON.stringify(shell)).update(String(bundle["index.html"]?.source||"")).update(JSON.stringify(snapshot)).digest("hex").slice(0,16);
      this.emitFile({type:"asset",fileName:"sw.js",source:worker
        .replace("__SHELL_VERSION__",JSON.stringify(version)).replace("__SHELL_FILES__",JSON.stringify(shell))});
    },
  }],
  build: {target:"safari16", commonjsOptions:{include:[/node_modules/,/\.cjs$/]}},
});
