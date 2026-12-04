const {createPublicKey, verify} = require('node:crypto');
const {gt, valid} = require('semver');

const publicKey = createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEAedD1Y+aBLfrVWtt3a0k04chtDHh+RdMJb/djrG5m4Tg=', 'base64'),
  format: 'der',
  type: 'spki',
});
const installerName = version => `luma-${version}-Instalador.exe`;

function manifestPayload({version, size, sha256}) {
  return Buffer.from(`luma-desktop-nsis-x64-v1\n${version}\n${size}\n${sha256}\n`, 'utf8');
}

function parseManifest(body, currentVersion, key = publicKey) {
  const release = JSON.parse(body);
  if (!release || typeof release.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.version)
      || valid(release.version) !== release.version
      || !Number.isSafeInteger(release.size) || release.size <= 0 || release.size > 1024 ** 3
      || typeof release.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(release.sha256)
      || typeof release.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(release.signature)
      || !verify(null, manifestPayload(release), key, Buffer.from(release.signature, 'base64'))) {
    throw new Error('Manifiesto de actualización inválido.');
  }
  return gt(release.version, currentVersion)
    ? {version: release.version, size: release.size, sha256: release.sha256}
    : null;
}

module.exports = {installerName, manifestPayload, parseManifest};
