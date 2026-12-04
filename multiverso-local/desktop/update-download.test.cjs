const assert = require('node:assert/strict');
const {createHash, generateKeyPairSync, sign} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {downloadInstaller} = require('./app/luma-updates.cjs');
const {manifestPayload, parseManifest} = require('./app/update-manifest.cjs');

const binary = Buffer.from('Luma update fixture');
const release = {version:'1.0.4', size:binary.length, sha256:createHash('sha256').update(binary).digest('hex')};

test('only accepts a signed manifest for a newer release', () => {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const manifest = {...release, signature:sign(null, manifestPayload(release), privateKey).toString('base64')};
  assert.deepEqual(parseManifest(JSON.stringify(manifest), '1.0.3', publicKey), release);
  assert.equal(parseManifest(JSON.stringify(manifest), '1.0.4', publicKey), null);
  assert.throws(() => parseManifest(JSON.stringify({...manifest, version:'1.0.5'}), '1.0.3', publicKey));
  assert.throws(() => parseManifest(JSON.stringify({...manifest, sha256:'0'.repeat(64)}), '1.0.3', publicKey));
});

test('streams the installer and exposes it only after verification', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-update-test-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const percent = [];
  const file = await downloadInstaller(release, directory, n => percent.push(n), AbortSignal.timeout(5000), async url => {
    assert.match(url, /\/download\/v1\.0\.4\/luma-1\.0\.4-Instalador\.exe$/);
    return new Response(binary);
  });
  assert.deepEqual(await fs.readFile(file), binary);
  assert.deepEqual(await fs.readdir(directory), [path.basename(file)]);
  assert.deepEqual(percent, [99]);
});

test('discards truncated, oversized and modified installers', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-update-test-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  for (const body of [binary.subarray(1), Buffer.concat([binary, binary]), Buffer.alloc(binary.length)]) {
    await assert.rejects(downloadInstaller(release, directory, () => {}, AbortSignal.timeout(5000),
      async () => new Response(body)));
    assert.deepEqual(await fs.readdir(directory), []);
  }
});
