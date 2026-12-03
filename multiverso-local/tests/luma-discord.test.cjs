const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createDiscordPresence, packet, APPLICATION_ID } = require('../desktop/app/luma/discord.cjs');

test('Discord shares only opted-in activity and clears it immediately', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'luma-discord-fixture-'));
  const frames = [], sockets = [];
  let clock = 1_000_000;
  const connect = address => {
    assert.equal(address, '\\\\.\\pipe\\discord-ipc-0');
    const socket = new EventEmitter();
    socket.setTimeout = () => {};
    socket.write = bytes => frames.push([bytes.readUInt32LE(), JSON.parse(bytes.subarray(8))]);
    socket.end = socket.write;
    socket.destroy = () => {};
    sockets.push(socket);
    return socket;
  };
  const config = { dataDir: directory, platform: 'win32', connect, now: () => clock };
  const presence = createDiscordPresence(config);
  try {
    presence.start();
    presence.setSection('films');
    assert.equal(sockets.length, 0);
    presence.setEnabled(true);
    const socket = sockets[0];
    socket.emit('connect');
    assert.deepEqual(frames[0], [0, { v: 1, client_id: APPLICATION_ID }]);
    const ready = packet(1, { evt: 'READY' });
    socket.emit('data', ready.subarray(0, 5));
    assert.equal(frames.length, 1);
    socket.emit('data', ready.subarray(5));
    assert.equal(frames.at(-1)[1].args.activity.details, 'Explorando películas');
    clock += 5000;
    presence.setPlayback({ title: 'Serie de prueba', season: 2, episode: 9, phase: 'playing' });
    assert.equal(frames.at(-1)[1].args.activity.state, 'Reproduciendo · T2 E9');
    assert.equal(frames.at(-1)[1].args.activity.details, 'Serie de prueba');
    assert.equal(frames.at(-1)[1].args.activity.type, 3);
    clock += 5000;
    presence.setPlayback({ title: 'Serie de prueba', season: 2, episode: 9, phase: 'playing', paused: true });
    assert.equal(frames.at(-1)[1].args.activity.state, 'En pausa · T2 E9');
    presence.setSection(null);
    assert.equal(frames.at(-1)[1].args.activity, null);
    assert.equal(createDiscordPresence(config).status().enabled, true);
    presence.setEnabled(false);
    assert.equal(frames.at(-1)[1].args.activity, null);
    assert.equal(createDiscordPresence(config).status().enabled, false);
  } finally {
    presence.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
