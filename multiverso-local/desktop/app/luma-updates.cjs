const fs = require('node:fs');
const path = require('node:path');
const {app, dialog, shell} = require('electron');
const {gt, valid} = require('semver');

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
  if (!app.isPackaged || process.platform !== 'win32') return;
  if (!fs.existsSync(config)) {
    let lastOffered;
    let checking = false;
    return schedule(window, async () => {
      if (window.isDestroyed() || checking) return;
      checking = true;
      try {
        const response = await fetch('https://api.github.com/repos/crlkss/luma/releases/latest', {
          headers: {accept: 'application/vnd.github+json'},
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) return;
        const release = await response.json();
        const tag = release.tag_name;
        const version = typeof tag === 'string' && valid(tag);
        if (!version || !gt(version, app.getVersion()) || lastOffered === tag || window.isDestroyed()) return;
        const installer = `luma-${version}-Instalador.exe`;
        if (!Array.isArray(release.assets) || !release.assets.some(asset => asset?.name === installer)) return;
        lastOffered = tag;
        const {response: choice} = await dialog.showMessageBox(window, {
          type: 'info', title: 'Actualización de Luma', message: `Luma ${version} está disponible`,
          detail: 'Abre GitHub para descargar e instalar la nueva versión.',
          buttons: ['Abrir GitHub', 'Más tarde'], defaultId: 0, cancelId: 1,
        });
        if (choice === 0) await shell.openExternal('https://github.com/crlkss/luma/releases/tag/'+encodeURIComponent(tag));
      } catch {
        report('update-failed', {stage: 'check'});
      } finally {
        checking = false;
      }
    });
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
  const check = async () => {
    if (checking || downloaded || window.isDestroyed()) return;
    checking = true;
    let userAccepted = false;
    try {
      const result = await autoUpdater.checkForUpdates();
      const version = result?.updateInfo.version;
      if (!result?.isUpdateAvailable || !version || offeredVersion === version || window.isDestroyed()) return;

      offeredVersion = version;
      const {response} = await dialog.showMessageBox(window, {
        type: 'info', title: 'Actualización de Luma',
        message: `Luma ${version} está disponible`,
        detail: 'Puedes seguir usando Luma mientras se descarga.',
        buttons: ['Descargar', 'Más tarde'], defaultId: 0, cancelId: 1,
      });
      if (response !== 0 || window.isDestroyed()) return;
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
    } finally {
      checking = false;
    }
  };
  return schedule(window, check);
}

function schedule(window, check) {
  const initial = setTimeout(check, 10000);
  const interval = setInterval(check, 6 * 60 * 60 * 1000);
  initial.unref();
  interval.unref();
  window.once('closed', () => {
    clearTimeout(initial);
    clearInterval(interval);
  });
}

module.exports = {installedRelease, startUpdates};
