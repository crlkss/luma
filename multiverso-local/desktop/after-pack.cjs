const fs=require('node:fs'),path=require('node:path');
module.exports=async context=>{
 const from=path.join(__dirname,'web','node_modules');
 const to=path.join(context.appOutDir,'resources','web','node_modules');
 // electron-builder excludes node_modules from extraResources. The standalone
 // Next server is a second application and needs its own traced runtime tree.
 fs.cpSync(from,to,{recursive:true,dereference:true});
 for(const file of ['next/package.json','next/dist/server/next.js','react/package.json','react-dom/package.json']){
  if(!fs.existsSync(path.join(to,file)))throw new Error('Falta una dependencia del servidor en el paquete: '+file);
 }
};
