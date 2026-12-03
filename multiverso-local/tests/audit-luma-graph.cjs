const ts=require("typescript"),fs=require("fs"),path=require("path");
const roots=["app","components","lib","desktop/app"];
const normalize=p=>path.relative(process.cwd(),p).replaceAll("\\","/");
function scan(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(d=>d.name==="node_modules"?[]:d.isDirectory()?scan(path.join(dir,d.name)): [path.resolve(dir,d.name)]);}
const files=roots.flatMap(scan).filter(f=>/\.(tsx?|cjs|mjs|mts|cts|tsx|css)$/.test(f));
const names=new Set(files.map(normalize)), graph={};
for(const file of files){
 const content=fs.readFileSync(file,"utf8");
 const specs=ts.preProcessFile(content,true,true).importedFiles.map(s=>s.fileName);
 for(const match of content.matchAll(/\brequire\(['"]([^'"]+)['"]\)/g))specs.push(match[1]);
 graph[normalize(file)]=[...new Set(specs.flatMap(spec=>{
  if(!spec.startsWith(".")&&!spec.startsWith("@/"))return [];
  const base=spec.startsWith("@/")?spec.slice(2):normalize(path.resolve(path.dirname(file),spec));
  const result=[base,...[".ts",".tsx",".mts",".cjs","/index.ts","/index.tsx"].map(ext=>base+ext)].find(p=>names.has(p));
  return result?[result]:[];
 }))].sort();
}
const indexes=new Map(), lows=new Map(), stack=[], active=new Set(), cycles=[];
function visit(name){
 indexes.set(name,indexes.size);lows.set(name,indexes.get(name));stack.push(name);active.add(name);
 for(const dep of graph[name]){
  if(!indexes.has(dep)){visit(dep);lows.set(name,Math.min(lows.get(dep),lows.get(name)));}
  else if(active.has(dep))lows.set(name,Math.min(lows.get(name),indexes.get(dep)));
 }
 if(lows.get(name)!==indexes.get(name))return;
 const group=[];
 do{group.push(stack.pop());active.delete(group.at(-1));}while(group.at(-1)!==name);
 if(group.length>1||graph[name].includes(name))cycles.push(group.sort());
}
Object.keys(graph).forEach(name=>{if(!indexes.has(name))visit(name);});
console.log(JSON.stringify({files:files.length,edges:Object.values(graph).flat().length,cycles,graph},null,2));
