const fs=require('node:fs');
const path=require('node:path');
const {createPackageWithOptions,listPackage}=require('@electron/asar');

module.exports=async context=>{
  const resources=path.join(context.appOutDir,'resources');
  const stage=fs.mkdtempSync(path.join(context.outDir,'.web-asar-'));
  const archive=path.join(resources,'web.asar');
  const source=path.join(__dirname,'web');
  try {
    fs.cpSync(source,stage,{recursive:true,dereference:true,filter:file=>{
      const relative=path.relative(source,file).split(path.sep).join('/');
      return !/^(?:data|\.next\/cache|\.next\/server\/route-cache)(?:\/|$)/.test(relative)
        && !/(?:^|\/)\.env|\.sqlite(?:$|-)/.test(relative);
    }});
    await createPackageWithOptions(stage,archive,{unpack:'*.{node,dll,exe}'});
    const packaged=new Set(listPackage(archive).map(file=>file.replace(/\\/g,'/')));
    for(const file of ['/server.js','/node_modules/next/package.json','/node_modules/next/dist/server/next.js','/node_modules/react/package.json']){
      if(!packaged.has(file))throw new Error('Falta una dependencia del servidor en el paquete: '+file);
    }
    for(const file of packaged){
      if(/\.(?:node|dll|exe)$/i.test(file)&&!fs.existsSync(path.join(archive+'.unpacked',file.slice(1)))){
        throw new Error('Falta un binario externo en el paquete: '+file);
      }
    }
  } finally {
    if(path.dirname(stage)===path.resolve(context.outDir)&&path.basename(stage).startsWith('.web-asar-')){
      fs.rmSync(stage,{recursive:true,force:true,maxRetries:3});
    }
  }
};
