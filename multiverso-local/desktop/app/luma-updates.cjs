const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {once} = require('node:events');
const {pipeline} = require('node:stream/promises');
const {gt, valid} = require('semver');
const {installerName, parseManifest} = require('./update-manifest.cjs');
const {reconstruct}=require('./ota.cjs');

const releaseBase = 'https://github.com/crlkss/luma/releases';
const manifestUrl = releaseBase + '/latest/download/luma-desktop.json';

async function readPublicRelease(currentVersion, signal, request = fetch) {
  const response = await request(manifestUrl, {cache:'no-store', signal});
  if (!response.ok || !response.body) throw new Error('No se pudo consultar la versión publicada.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 8192) throw new Error('Manifiesto demasiado grande.');
    chunks.push(chunk);
  }
  return parseManifest(Buffer.concat(chunks).toString('utf8'), currentVersion);
}

async function downloadInstaller(release, directory, onProgress, signal, request = fetch) {
  const file = path.join(directory, installerName(release.version));
  const pending = file + '.part';
  const timeout = new AbortController();
  const downloadSignal = AbortSignal.any([signal, timeout.signal]);
  const expire = () => timeout.abort();
  const timer = setTimeout(expire, 30000);
  try {
    const response = await request(`${releaseBase}/download/v${release.version}/${installerName(release.version)}`, {
      headers:{'Accept-Encoding':'identity'}, signal:downloadSignal,
    });
    if (!response.ok || !response.body) throw new Error('No se pudo abrir la descarga.');
    const expectedSize = response.headers.get('content-length');
    if (expectedSize !== null && Number(expectedSize) !== release.size) {
      throw new Error('El tamaño del instalador cambió.');
    }
    const hash = createHash('sha256');
    let received = 0;
    let shown = 0;
    const output = fs.createWriteStream(pending, {flags:'wx'});
    const closed = new Promise(resolve => output.once('close', resolve));
    try {
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          timer.refresh();
          received += chunk.byteLength;
          if (received > release.size) throw new Error('El instalador es demasiado grande.');
          hash.update(chunk);
          const percent = Math.min(99, Math.floor(100 * received / release.size));
          if (percent > shown) {
            shown = percent;
            onProgress(percent);
          }
          yield chunk;
        }
      }, output, {signal:downloadSignal});
    } finally {
      output.destroy();
      await closed;
    }
    if (received !== release.size || hash.digest('hex') !== release.sha256) {
      throw new Error('No se pudo verificar el instalador.');
    }
    await fs.promises.rename(pending, file);
    return file;
  } catch (error) {
    timeout.abort();
    await fs.promises.unlink(pending).catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadDelta(release,current,directory,onProgress,signal,request=fetch){
  const base=path.join(directory,installerName(current));
  if(!fs.existsSync(base))return null;
  const delta=path.join(directory,'update.delta.part'),target=path.join(directory,installerName(release.version)),partial=target+'.part';
  try{
    const response=await request(`${releaseBase}/download/v${release.version}/luma-desktop-from-${current}.delta`,{signal:AbortSignal.any([signal,AbortSignal.timeout(120000)]),headers:{'Accept-Encoding':'identity'}});
    const size=Number(response.headers.get('content-length'));
    if(!response.ok||!response.body||!size||size>=release.size*.9)return null;
    let received=0;
    await pipeline(response.body,async function*(chunks){for await(const chunk of chunks){received+=chunk.byteLength;if(received>size)throw Error('Delta demasiado grande');onProgress(Math.min(95,Math.floor(received/size*95)));yield chunk;}},fs.createWriteStream(delta,{flags:'wx'}),{signal});
    if(received!==size)throw Error('Delta incompleto');
    await reconstruct(base,delta,partial,release,signal);
    await fs.promises.rename(partial,target);onProgress(99);return target;
  }catch(error){if(signal.aborted)throw error;return null;}
  finally{await Promise.allSettled([fs.promises.unlink(delta),fs.promises.unlink(partial)]);}
}

async function launchInstaller(file) {
  const installer = spawn(file, ['--updated', '/S', '--force-run'], {
    detached:true, stdio:'ignore', windowsHide:true,
  });
  await once(installer, 'spawn');
  installer.unref();
}

function installedRelease(dataDir, existingInstallation) {
  const {app} = require('electron');
  const version = app.getVersion();
  const file = path.join(dataDir, 'luma-installed-release.json');
  let previous;
  try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (previous?.version === version) return previous;

  const updated = previous
    ? valid(version) && valid(previous.version) && gt(version, previous.version)
    : existingInstallation;
  const info = {version, updatedAt: updated ? new Date().toISOString() : null};
  fs.writeFileSync(file + '.tmp', JSON.stringify(info), 'utf8');
  fs.renameSync(file + '.tmp', file);
  return info;
}

function startUpdates(window, restart, report) {
  const {app} = require('electron');
  const config = path.join(process.resourcesPath, 'app-update.yml');
  const supported = app.isPackaged && process.platform === 'win32'
    && fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Luma.exe'));
  let state = {status:supported ? 'idle' : 'unavailable'};
  const lifetime = new AbortController();
  const send = next => {
    state = next;
    if (!window.isDestroyed()) {
      window.webContents.send('luma:update-state', state);
      if (state.status === 'downloading') window.setProgressBar(state.percent / 100);
      if (state.status === 'installing') window.setProgressBar(1);
      if (state.status === 'error') window.setProgressBar(-1);
    }
    return state;
  };

  const autoUpdater = supported && fs.existsSync(config)
    ? require('electron-updater').autoUpdater : null;
  if (autoUpdater) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.logger = null;
    autoUpdater.on('error', () => {});
  }

  const directory = path.join(app.getPath('userData'), 'installer-cache');
  const cleanup = supported ? clearInstallerCache(directory,app.getVersion()) : Promise.resolve();
  let release;
  let checking;
  const check = () => {
    if (!supported || lifetime.signal.aborted || ['downloading','installing'].includes(state.status)) {
      return Promise.resolve(state);
    }
    if (checking) return checking;
    send({status:'checking'});
    checking = (async () => {
      try {
        if (autoUpdater) {
          const result = await autoUpdater.checkForUpdates();
          release = result?.isUpdateAvailable ? result.updateInfo : null;
        } else {
          release = await readPublicRelease(app.getVersion(), AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]));
        }
        return send(release ? {status:'available', version:release.version, size:release.size} : {status:'current'});
      } catch {
        release = null;
        if (!lifetime.signal.aborted) report('update-failed', {stage:'check'});
        return send({status:'error', stage:'check'});
      } finally {
        checking = undefined;
      }
    })();
    return checking;
  };

  const install = async () => {
    if (!release || lifetime.signal.aborted
        || (state.status !== 'available' && !(state.status === 'error' && state.stage === 'download'))) return state;
    const {version, size} = release;
    send({status:'downloading', version, size, percent:0});
    const progress = percent => send({status:'downloading', version, size, percent});
    try {
      let launch;
      if (autoUpdater) {
        const listener = event => progress(Math.min(99, Math.floor(event.percent)));
        autoUpdater.on('download-progress', listener);
        try { await autoUpdater.downloadUpdate(); }
        finally {autoUpdater.removeListener('download-progress', listener);}
        launch = () => autoUpdater.quitAndInstall(true, true);
      } else {
        await cleanup;
        await fs.promises.mkdir(directory, {recursive:true});
        const file = await downloadDelta(release,app.getVersion(),directory,progress,lifetime.signal) || await downloadInstaller(release, directory, progress, lifetime.signal);
        launch = () => launchInstaller(file);
      }
      lifetime.signal.throwIfAborted();
      send({status:'installing', version});
      restart(launch);
      return state;
    } catch {
      if (!lifetime.signal.aborted) report('update-failed', {stage:'download'});
      return send({status:'error', stage:'download', version, size});
    }
  };

  if (supported) {
    const initial = setTimeout(check, 2500);
    const interval = setInterval(() => {
      if (['idle','current'].includes(state.status) || (state.status === 'error' && state.stage === 'check')) void check();
    }, 6 * 60 * 60 * 1000);
    initial.unref();
    interval.unref();
    window.once('closed', () => {
      clearTimeout(initial);
      clearInterval(interval);
      lifetime.abort();
    });
  }
  return {check, install, status:() => state};
}

async function clearInstallerCache(directory,current) {
  const files = await fs.promises.readdir(directory).catch(() => []);
  await Promise.all(files.filter(name => name!==installerName(current)&&(/^luma-\d+\.\d+\.\d+-Instalador\.exe(?:\.part)?$/.test(name)||name==='update.delta.part'))
    .map(name => fs.promises.unlink(path.join(directory, name)).catch(() => {})));
}

module.exports = {downloadDelta, downloadInstaller, installedRelease, readPublicRelease, startUpdates};
