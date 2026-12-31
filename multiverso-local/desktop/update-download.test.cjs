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

test('recovers shifted unchanged bytes from an OTA and verifies the exact target', async t => {
  const {randomBytes}=require('node:crypto');
  const {execFileSync}=require('node:child_process');
  const {downloadDelta}=require('./app/luma-updates.cjs');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'luma-ota-test-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const base=randomBytes(32768*8);
  const target=Buffer.concat([Buffer.from('new header'),base.subarray(0,32768*3),randomBytes(4096),base.subarray(32768*4)]);
  const basePath=path.join(directory,'luma-1.0.3-Instalador.exe'),targetPath=path.join(directory,'target'),patchPath=path.join(directory,'fixture.delta');
  await fs.writeFile(basePath,base);await fs.writeFile(targetPath,target);
  execFileSync(process.execPath,[path.join(__dirname,'../../tools/make-ota.cjs'),basePath,targetPath,patchPath]);
  const patch=await fs.readFile(patchPath);assert.ok(patch.length<target.length/4);
  const release={version:'1.0.4',size:target.length,sha256:createHash('sha256').update(target).digest('hex')};
  const fetchPatch=body=>async url=>{assert.match(url,/luma-desktop-from-1\.0\.3\.delta$/);return new Response(body,{headers:{'content-length':String(body.length)}});};
  const corrupt=Buffer.from(patch);corrupt[44]=255;
  assert.equal(await downloadDelta(release,'1.0.3',directory,()=>{},AbortSignal.timeout(5000),fetchPatch(corrupt)),null);
  assert.equal(await downloadDelta(release,'1.0.3',directory,()=>{},AbortSignal.timeout(5000),async()=>new Response(null,{status:404})),null);
  const file=await downloadDelta(release,'1.0.3',directory,()=>{},AbortSignal.timeout(5000),fetchPatch(patch));
  assert.deepEqual(await fs.readFile(file),target);
});
