const fs = require('node:fs');
const path = require('node:path');
const {app, dialog, shell} = require('electron');
const {gt, valid} = require('semver');
const repository = 'https://github.com/crlkss/luma';

async function checkPublicRelease(currentVersion, request = fetch) {
  const response = await request(repository + '/releases/latest', {
    method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if (response.status !== 302 && response.status !== 303 && response.status !== 307) {
    throw new Error('GitHub no devolvió la última versión publicada.');
  }
  const target = new URL(response.headers.get('location') || '/', repository);
  const tag = /^\/crlkss\/luma\/releases\/tag\/([^/]+)$/.exec(target.pathname)?.[1];
  const version = tag && valid(tag);
  if (target.origin !== 'https://github.com' || !version) throw new Error('Versión publicada inválida.');
  if (!gt(version, currentVersion)) return null;
  const file = await request(repository + '/releases/download/' + tag + '/luma-' + version + '-Instalador.exe', {
    method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000),
  });
  if (!file.ok && ![302,303,307].includes(file.status)) throw new Error('El instalador aún no está disponible.');
  return {version, page: repository + '/releases/tag/' + tag};
}

function installedRelease(dataDir, existingInstallation) {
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
  const config = path.join(process.resourcesPath, 'app-update.yml');
  if (!app.isPackaged || process.platform !== 'win32') return async () => ({status:'unavailable'});
  if (!fs.existsSync(config)) {
    let lastOffered;
    let checking = false;
    const check = async (manual = false) => {
      if (window.isDestroyed() || checking) return {status:'busy'};
      checking = true;
      try {
        const release = await checkPublicRelease(app.getVersion());
        if (!release) return {status:'current'};
        const {version, page} = release;
        if ((!manual && lastOffered === version) || window.isDestroyed()) return {status:'available',version};
        lastOffered = version;
        const {response: choice} = await dialog.showMessageBox(window, {
          type: 'info', title: 'Actualización de Luma', message: `Luma ${version} está disponible`,
          detail: 'Abre GitHub para descargar e instalar la nueva versión.',
          buttons: ['Abrir GitHub', 'Más tarde'], defaultId: 0, cancelId: 1,
        });
        if (choice === 0) await shell.openExternal(page);
        return {status:'available',version};
      } catch {
        report('update-failed', {stage: 'check'});
        return {status:'error'};
      } finally {
        checking = false;
      }
    };
    schedule(window, check);
    return check;
  }

  const {autoUpdater} = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableWebInstaller = true;
  autoUpdater.allowPrerelease = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = null;
  autoUpdater.on('error', () => {});

  let checking = false;
  let downloaded = false;
  let offeredVersion;
  const check = async (manual = false) => {
    if (checking || downloaded || window.isDestroyed()) return {status:'busy'};
    checking = true;
    let userAccepted = false;
    try {
      const result = await autoUpdater.checkForUpdates();
      const version = result?.updateInfo.version;
      if (!result?.isUpdateAvailable || !version) return {status:'current'};
      if ((!manual && offeredVersion === version) || window.isDestroyed()) return {status:'available',version};

      offeredVersion = version;
      const {response} = await dialog.showMessageBox(window, {
        type: 'info', title: 'Actualización de Luma',
        message: `Luma ${version} está disponible`,
        detail: 'Puedes seguir usando Luma mientras se descarga.',
        buttons: ['Descargar', 'Más tarde'], defaultId: 0, cancelId: 1,
      });
      if (response !== 0 || window.isDestroyed()) return {status:'available',version};
      userAccepted = true;
      await autoUpdater.downloadUpdate();
      downloaded = true;
      if (window.isDestroyed()) return;
      const ready = await dialog.showMessageBox(window, {
        type: 'info', title: 'Actualización lista',
        message: 'Reinicia Luma para aplicar la actualización',
        detail: 'También se instalará la próxima vez que cierres Luma.',
        buttons: ['Reiniciar ahora', 'Más tarde'], defaultId: 0, cancelId: 1,
      });
      if (ready.response === 0 && !window.isDestroyed()) {
        restart(() => autoUpdater.quitAndInstall(true, true));
      }
      return {status:'available',version};
    } catch {
      report('update-failed', {stage: userAccepted ? 'download' : 'check'});
      if (userAccepted && !window.isDestroyed()) {
        offeredVersion = undefined;
        void dialog.showMessageBox(window, {
          type: 'warning', title: 'Actualización de Luma',
          message: 'No se pudo descargar o verificar la actualización.',
          detail: 'Luma volverá a comprobar si está disponible.',
        }).catch(() => {});
      }
      return {status:'error'};
    } finally {
      checking = false;
    }
  };
  schedule(window, check);
  return check;
}

function schedule(window, check) {
  const initial = setTimeout(check, 5000);
  const interval = setInterval(check, 6 * 60 * 60 * 1000);
  initial.unref();
  interval.unref();
  window.once('closed', () => {
    clearTimeout(initial);
    clearInterval(interval);
  });
}

module.exports = {checkPublicRelease, installedRelease, startUpdates};
