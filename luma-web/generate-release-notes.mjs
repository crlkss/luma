import fs from "node:fs";
const source=new URL("../RELEASE-NOTES.md",import.meta.url);
const target=new URL("../multiverso-local/lib/luma/generated/release-notes.json",import.meta.url);
export function generateReleaseNotes(){
  const versions={};
  let version;
  for(const line of fs.readFileSync(source,"utf8").split(/\r?\n/)){
    const heading=line.match(/^# Luma(?: Android)? (\d+\.\d+\.\d+)\b/);
    if(heading){version=heading[1];versions[version]??=[];}
    else if(version&&line.startsWith("- "))versions[version].push(line.slice(2).trim());
  }
  const latest=Object.keys(versions)[0];
  if(!latest||!versions[latest].length)throw Error("Missing release notes for the latest Luma version");
  const desktop=JSON.parse(fs.readFileSync(new URL("../multiverso-local/desktop/app/package.json",import.meta.url),"utf8")).version;
  const android=fs.readFileSync(new URL("../luma-android/app/build.gradle",import.meta.url),"utf8").match(/versionName\s+'([^']+)'/)?.[1];
  for(const installed of [desktop,android])if(installed&&!versions[installed]?.length)throw Error("Missing release notes for Luma "+installed);
  let previous;
  try{previous=JSON.parse(fs.readFileSync(target,"utf8"));}catch{}
  const data={latest,updatedAt:previous?.latest===latest?previous.updatedAt:new Date().toISOString(),versions};
  const output=JSON.stringify(data,null,2)+"\n";
  if(!previous||JSON.stringify(previous,null,2)+"\n"!==output)fs.writeFileSync(target,output,"utf8");
}
generateReleaseNotes();
