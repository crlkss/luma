import type { NextConfig } from "next";
const config:NextConfig={output:"standalone",outputFileTracingRoot:process.cwd(),devIndicators:false,serverExternalPackages:["node:sqlite"]};
export default config;
