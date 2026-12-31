const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const APPLICATION_ID = '1576827010569740358';
const IPC_PREFIX = '\\\\.\\pipe\\discord-ipc-';
const SECTIONS = {
  home: 'Explorando Inicio', films: 'Explorando películas', series: 'Explorando series',
  search: 'Buscando en el catálogo', list: 'Consultando Mi lista', downloads: 'Consultando Descargas', history: 'Consultando el historial',
  library: 'Explorando la biblioteca', details: 'Consultando una ficha', party: 'En Ver juntos',
  settings: 'En Ajustes', catalog: 'Explorando el catálogo',
};

function packet(opcode, body) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode);
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function cleanTitle(value) {
  if (typeof value !== 'string') return '';
  let title = '', bytes = 0;
  for (const char of value.slice(0, 256).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()) {
    bytes += Buffer.byteLength(char);
    if (bytes > 128) break;
    title += char;
  }
  return title;
}

function createDiscordPresence({ dataDir, connect = net.createConnection, platform = process.platform, now = Date.now }) {
  const setting = path.join(dataDir, 'luma-discord.json');
  const available = platform === 'win32';
  let enabled = false;
  try { enabled = available && JSON.parse(fs.readFileSync(setting, 'utf8')).enabled === true; } catch {}
  let socket, ready = false, stopped = false, timer, retry, sent, sentAt = -Infinity;
  let section = null, playback = null, activity = null, startedAt, activityKey;
  let backoff = 3000;

  function status() { return { available, enabled, connected: ready }; }

  function refresh() {
    let details = SECTIONS[section], state, key = section;
    if (section !== null && playback?.title && ['playing', 'loading', 'resolving'].includes(playback.phase)) {
      details = playback.title;
      const verb = playback.phase !== 'playing' || playback.buffering ? 'Cargando' : playback.paused ? 'En pausa' : 'Reproduciendo';
      state = Number.isInteger(playback.episode) ? `${verb} · T${playback.season} E${playback.episode}` : verb;
      key = JSON.stringify([playback.title, playback.season, playback.episode]);
    }
    if (key !== activityKey || !startedAt) {
      activityKey = key;
      startedAt = Math.floor(now() / 1000);
    }
    activity = details ? { details, ...(state ? { state, type: 3 } : {}), timestamps: { start: startedAt }, instance: false } : null;
    flush();
  }

  function flush() {
    clearTimeout(timer);
    if (!ready || !socket || !enabled) return;
    const key = JSON.stringify(activity);
    if (key === sent) return;
    const delay = activity === null ? 0 : Math.max(0, 4500 - (now() - sentAt));
    if (delay) {
      timer = setTimeout(flush, delay);
      timer.unref?.();
      return;
    }
    socket.write(packet(1, { cmd: 'SET_ACTIVITY', nonce: randomUUID(), args: { pid: process.pid, activity } }));
    sent = key;
    sentAt = now();
  }

  function disconnect(clear) {
    clearTimeout(timer);
    clearTimeout(retry);
    const active = socket;
    socket = undefined;
    if (active) {
      if (ready && clear && !active.destroyed) {
        active.end(packet(1, { cmd: 'SET_ACTIVITY', nonce: randomUUID(), args: { pid: process.pid, activity: null } }));
        const fallback = setTimeout(() => active.destroy(), 300);
        fallback.unref?.();
      } else active.destroy();
    }
    ready = false;
    sent = undefined;
    sentAt = -Infinity;
  }

  function open(index = 0) {
    if (!enabled || stopped || socket) return;
    const client = connect(IPC_PREFIX + index);
    socket = client;
    let input = Buffer.alloc(0);
    let acknowledged = false;
    client.once('connect', () => client.write(packet(0, { v: 1, client_id: APPLICATION_ID })));
    client.setTimeout(2200, () => client.destroy());
    client.on('data', chunk => {
      if (socket !== client) return;
      input = Buffer.concat([input, chunk]);
      while (input.length >= 8) {
        const length = input.readUInt32LE(4);
        if (length > 65536) { client.destroy(); return; }
        if (input.length < length + 8) return;
        const opcode = input.readUInt32LE(0);
        let message;
        try { message = JSON.parse(input.toString('utf8', 8, 8 + length)); }
        catch { client.destroy(); return; }
        input = input.subarray(length + 8);
        if (opcode === 2) { client.destroy(); return; }
        if (opcode === 3) client.write(packet(4, message));
        if (opcode === 1 && message?.evt === 'READY') {
          acknowledged = ready = true;
          backoff = 3000;
          client.setTimeout(0);
          flush();
        }
      }
    });
    client.on('error', () => {});
    client.once('close', () => {
      if (socket !== client) return;
      disconnect(false);
      if (!enabled || stopped) return;
      if (!acknowledged && index < 9) open(index + 1);
      else {
        retry = setTimeout(() => open(), backoff);
        retry.unref?.();
        backoff = Math.min(backoff * 2, 30000);
      }
    });
  }

  function setEnabled(value) {
    if (enabled === value || !available || stopped) return status();
    const temp = setting + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({ enabled: value }), { mode: 0o600 });
    fs.renameSync(temp, setting);
    enabled = value;
    if (enabled) { refresh(); open(); }
    else disconnect(true);
    return status();
  }

  return {
    status, setEnabled,
    start: () => { refresh(); open(); },
    setSection: value => {
      const next = value === null ? null : Object.hasOwn(SECTIONS, value) ? value : 'catalog';
      if (section !== next) { section = next; refresh(); }
    },
    setPlayback: value => {
      const next = value ? { ...value, title: cleanTitle(value.title) } : null;
      if (JSON.stringify(playback) !== JSON.stringify(next)) { playback = next; refresh(); }
    },
    close: () => { stopped = true; disconnect(true); },
  };
}

module.exports = { createDiscordPresence, packet, APPLICATION_ID };
