import type { NextConfig } from "next";
const config:NextConfig={output:"standalone",outputFileTracingRoot:process.cwd(),devIndicators:false,serverExternalPackages:["node:sqlite","quickjs-emscripten"],
  experimental:{isrFlushToDisk:false},
  outputFileTracingIncludes:{"/api/\\[...path\\]":["./lib/luma/generated/nuvio-html.js"]}};
export default config;
