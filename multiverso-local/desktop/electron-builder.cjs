const path = require('node:path');

const branding = file => path.join(__dirname, 'branding', file);
const feed = process.env.LUMA_UPDATE_FEED_URL?.trim();
const publisher = process.env.LUMA_UPDATE_PUBLISHER?.trim();
if (feed) {
  const url = new URL(feed);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !publisher) {
    throw new Error('Configura una URL HTTPS de distribución y LUMA_UPDATE_PUBLISHER para el instalador firmado.');
  }
}

module.exports = {
  appId: 'local.multiverso.desktop',
  productName: 'Luma',
  electronVersion: require('electron/package.json').version,
  directories: {
    app: path.join(__dirname, 'app'),
    output: path.join(__dirname, 'release'),
  },
  files: ['**/*'],
  extraResources: [
    {from: path.join(__dirname, 'web'), to: 'web', filter: ['**/*', '!data{,/**/*}', '!**/*.sqlite*', '!**/.env*', '!**/.next/cache/**', '!**/.next/server/route-cache/**']},
    {from: path.join(__dirname, 'runtime'), to: 'runtime'},
    {from: path.join(__dirname, 'vendor'), to: 'vendor',
      filter: ['**/*', '!ffmpeg.zip', '!mpv.7z', '!ffsubsync/**/__pycache__/**']},
    {from: branding('luma.ico'), to: 'branding/luma.ico'},
  ],
  asar: true,
  asarUnpack: ['node_modules/koffi/**', 'node_modules/@koromix/**'],
  afterPack: require('./after-pack.cjs'),
  ...(feed ? {
    publish: {provider: 'generic', url: feed.replace(/\/+$/, ''), channel: 'latest'},
    forceCodeSigning: true,
    detectUpdateChannel: false,
  } : {}),
  win: {
    target: [{target: 'nsis', arch: ['x64']}],
    icon: branding('luma.ico'),
    executableName: 'Luma',
    signExecutable: Boolean(feed),
    ...(feed ? {signtoolOptions: {publisherName: [publisher]}} : {}),
    artifactName: 'luma-${version}-Instalador.exe',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    shortcutName: 'Luma',
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    installerIcon: branding('luma.ico'),
    uninstallerIcon: branding('luma.ico'),
    installerSidebar: branding('sidebar.bmp'),
    installerHeader: branding('header.bmp'),
    include: branding('installer.nsh'),
    installerLanguages: ['es_ES'],
  },
  npmRebuild: false,
};
