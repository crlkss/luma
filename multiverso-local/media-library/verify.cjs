const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");
const index = require("./index.json");

const exec = promisify(execFile);
const mpv = process.env.LUMA_MPV || path.join(__dirname, "../desktop/vendor/mpv/mpv.com");

async function verifyEdition(edition) {
  for (const address of [edition.url, edition.evidence, ...(edition.subtitles || []).map(sub => sub.url)]) {
    const url = new URL(address);
    assert.ok(url.protocol === "https:" && !url.username && !url.password);
  }
  assert.ok(edition.quality >= 720 && edition.credit && edition.license);
  const started = performance.now();
  const userAgent = edition.requestHeaders?.["User-Agent"];
  const { stdout, stderr } = await exec(mpv, [
    "--no-config", "--vo=null", "--ao=null", "--frames=1", "--network-timeout=8",
    "--term-playing-msg=LUMA_FRAME ${width}x${height} ${audio-codec-name}",
    ...(userAgent ? [`--user-agent=${userAgent}`] : []),
    edition.url,
  ], { windowsHide:true, timeout:20000 });
  const frame = (stdout+stderr).match(/LUMA_FRAME\s+(\d+)x(\d+)\s+([^\r\n]+)/);
  assert.ok(frame, "El reproductor no confirmó un fotograma.");
  // Scope is commonly encoded without its letterbox, e.g. 1280×534.
  const minimumWidth = edition.quality >= 2160 ? 3840 : edition.quality >= 1080 ? 1920 : 1280;
  assert.ok(Number(frame[1]) >= minimumWidth || Number(frame[2]) >= edition.quality,
    "La edición no alcanza la clase HD anunciada.");
  if (!edition.silent) assert.doesNotMatch(frame[3], /unavailable/i, "El reproductor no detectó audio.");
  return { frame:frame[0], ms:Math.round(performance.now()-started) };
}

async function main() {
  const keys = process.argv.slice(2);
  const entries = Object.entries(index.titles).filter(([key]) => !keys.length || keys.includes(key));
  assert.ok(entries.length, "No hay títulos con esa clave.");
  const ids = new Set();
  const targets = new Set();
  for (const [canonical, alternate] of Object.entries(index.episodeAliases || {})) {
    const match = /^tv:([1-9]\d*):[1-9]\d*:[1-9]\d*$/.exec(canonical);
    const order = /^tv:([1-9]\d*):absolute:[1-9]\d*$/.exec(alternate);
    assert.ok(match && order && match[1] === order[1] && index.titles[alternate]?.length);
    assert.ok(!index.titles[canonical] && !targets.has(alternate), "Correspondencia de episodio ambigua.");
    targets.add(alternate);
  }
  for (const [key, editions] of entries) {
    assert.match(key, /^(movie:\d+|tv:\d+:(?:\d+|absolute):\d+)$/);
    if (key.includes(":absolute:")) assert.ok(targets.has(key), "Falta la correspondencia con un episodio TMDB.");
    for (const edition of editions) {
      assert.ok(!ids.has(edition.id), `Identificador repetido ${edition.id}`);
      ids.add(edition.id);
      try {
        const {frame, ms} = await verifyEdition(edition);
        console.log(edition.id, frame, ms+" ms");
      } catch (error) {
        console.error(edition.id, error.code === "ERR_ASSERTION" ? error.message : error.code ?? error.message);
        process.exitCode = 1;
      }
    }
  }
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { verifyEdition };
