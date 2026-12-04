const fs = require('node:fs');
const path = require('node:path');
const {createHash, createPrivateKey, sign} = require('node:crypto');
const {installerName, manifestPayload, parseManifest} = require('./app/update-manifest.cjs');
const {version} = require('./app/package.json');

async function main() {
  const [installer, destination] = process.argv.slice(2);
  if (!installer || path.basename(installer) !== installerName(version) || !destination) {
    throw new Error('Indica el instalador de esta versión y la ruta de salida del manifiesto.');
  }
  const keyMaterial = process.env.LUMA_UPDATE_SIGNING_KEY;
  delete process.env.LUMA_UPDATE_SIGNING_KEY;
  if (!keyMaterial) throw new Error('Falta la clave de firma de actualizaciones.');
  const key = createPrivateKey({key:Buffer.from(keyMaterial, 'base64'), type:'pkcs8', format:'der'});
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(installer)) {
    hash.update(chunk);
    size += chunk.length;
  }
  const manifest = {version, size, sha256:hash.digest('hex')};
  manifest.signature = sign(null, manifestPayload(manifest), key).toString('base64');
  const body = JSON.stringify(manifest, null, 2) + '\n';
  parseManifest(body, '0.0.0');
  await fs.promises.writeFile(destination, body, {flag:'wx'});
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
