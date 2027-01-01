const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {reconstruct}=require('../multiverso-local/desktop/app/ota.cjs');
const [previous,current,mode]=process.argv.slice(2);
if(!previous||!current)throw Error('Usage: node tools/prepare-ota.cjs previous-release-directory current-release-directory');
const read=(directory,file)=>JSON.parse(fs.readFileSync(path.join(directory,file),'utf8'));
async function build(base,target,name,release){
  const patch=path.join(current,name),verified=patch+'.verified';
  if(!fs.existsSync(base)||!fs.existsSync(target)){console.log('No compatible base for '+name);return;}
  if(fs.existsSync(patch))fs.unlinkSync(patch);
  execFileSync(process.execPath,[path.join(__dirname,'make-ota.cjs'),base,target,patch],{stdio:'inherit'});
  if(!fs.existsSync(patch))return;
  try{await reconstruct(base,patch,verified,release,AbortSignal.timeout(120000));console.log('Verified '+name);}
  catch(error){fs.unlinkSync(patch);throw error;}
  finally{if(fs.existsSync(verified))fs.unlinkSync(verified);}
}
async function main(){
  if(mode!=="--android-only"){
    const old=read(previous,'luma-desktop.json'),next=read(current,'luma-desktop.json');
    await build(path.join(previous,`luma-${old.version}-Instalador.exe`),path.join(current,`luma-${next.version}-Instalador.exe`),`luma-desktop-from-${old.version}.delta`,next);
  }
  const oldAndroid=read(previous,'luma-android.json'),android=read(current,'luma-android.json');
  // A separate signed ABI-specific APK keeps Fire TV updates compact.
  const target=path.join(current,'Luma-Android.apk');
  await build(path.join(previous,'Luma-Android.apk'),target,`luma-android-from-${oldAndroid.versionCode}-universal.delta`,android);
  const fire=path.join(current,'Luma-Fire-TV.apk');
  if(fs.existsSync(fire)){
    const bytes=fs.readFileSync(fire);android.fire={size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    fs.writeFileSync(path.join(current,'luma-android.json'),JSON.stringify(android)+'\n');
    await build(path.join(previous,'Luma-Fire-TV.apk'),fire,`luma-android-from-${oldAndroid.versionCode}-arm.delta`,android.fire);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
