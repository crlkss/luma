const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');const source=path.join(root,'.next','standalone'),target=path.join(__dirname,'web');
if(!fs.existsSync(path.join(source,'server.js')))throw new Error('Compila Next antes de empaquetar');
const webBuild=path.join(target,'.next');
if(fs.existsSync(webBuild)){
 const resolvedTarget=fs.realpathSync(target);
 if(resolvedTarget!==path.join(fs.realpathSync(__dirname),'web')||
    fs.realpathSync(webBuild)!==path.join(resolvedTarget,'.next')){
   throw new Error('La carpeta de compilación web debe estar dentro de desktop/web');
 }
 fs.rmSync(webBuild,{recursive:true,force:true});
}
const runtimeDirectories=new Set([
 path.join(source,'data'),
 path.join(source,'.next','cache'),
 path.join(source,'.next','server','route-cache'),
]);
fs.cpSync(source,target,{recursive:true,filter:p=>!/^\.env|\.sqlite(?:$|-)/.test(path.basename(p))&&!runtimeDirectories.has(p)});
const standaloneEntry=path.join(target,'server.js');
const entry=fs.readFileSync(standaloneEntry,'utf8');
if(!entry.includes('process.chdir(__dirname)'))throw new Error('Cambió el punto de entrada de Next.');
fs.writeFileSync(standaloneEntry,entry.replace('process.chdir(__dirname)',
  "if (!process.env.LUMA_PACKED_WEB) process.chdir(__dirname)"));
fs.cpSync(path.join(root,'.next','static'),path.join(target,'.next','static'),{recursive:true});
fs.cpSync(path.join(root,'public'),path.join(target,'public'),{recursive:true});
fs.copyFileSync(path.join(root,'lib','track-language.cjs'),path.join(__dirname,'app','track-language.cjs'));
fs.copyFileSync(path.join(root,'lib','source-duration.cjs'),path.join(__dirname,'app','source-duration.cjs'));
fs.copyFileSync(path.join(root,'lib','http-health.cjs'),path.join(__dirname,'app','http-health.cjs'));
fs.copyFileSync(path.join(root,'lib','http-source.cjs'),path.join(__dirname,'app','http-source.cjs'));
fs.copyFileSync(path.join(root,'lib','racing.cjs'),path.join(__dirname,'app','racing.cjs'));
fs.copyFileSync(path.join(root,'lib','streamsync.cjs'),path.join(__dirname,'app','streamsync.cjs'));
fs.writeFileSync(path.join(__dirname,'app','THIRD-PARTY.md'),`# Componentes incluidos\n\n- Electron: https://github.com/electron/electron (MIT)\n- Tiramisu / GoStorm: https://github.com/MrRobotoGit/tiramisu (GPL-3.0; licencia y avisos en vendor; código correspondiente: Tiramisu-GoStorm-Multiverso-0.4.9-Fuentes.zip junto al instalador)\n- Stream Server 0.1.8: https://github.com/stremio-native/stream-server (MIT; binario Windows compilado con libtorrent)\n- libtorrent: https://github.com/arvidn/libtorrent (BSD-3-Clause)\n- mpv: https://mpv.io/installation/ (compilación shinchiro; licencias junto al binario)\n- FFmpeg: https://repo.jellyfin.org/files/ffmpeg/windows/ (GPL; licencias junto al binario)\n- go-mkvparse v0.14.0: https://github.com/remko/go-mkvparse (MIT; licencia incluida en vendor/go-mkvparse-LICENSE.txt)\n- Node.js: https://nodejs.org/ (MIT y licencias de terceros)\n\nLas claves y la base de datos personal permanecen fuera del ejecutable, en el equipo del usuario.\n`);
console.log('Recursos web preparados sin archivos .env.');
fs.appendFileSync(path.join(__dirname,'app','THIRD-PARTY.md'),
  '\n- LAPSE v2.5.1 (GPL-3.0). Licencia en vendor/lapse. Código fuente: https://github.com/Schwponaco-org/lapse/tree/v2.5.1\n'+
  '- FFSubSync 0.5.1 (MIT). Código fuente: https://github.com/smacke/ffsubsync. Las licencias de Python y sus paquetes se incluyen en vendor/ffsubsync.\n');
