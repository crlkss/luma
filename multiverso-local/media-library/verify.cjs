const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");
const index = require("./index.json");

const exec = promisify(execFile);
const mpv = process.env.LUMA_MPV || path.join(__dirname, "../desktop/vendor/mpv/mpv.com");

async function main() {
  const keys = process.argv.slice(2);
  const entries = Object.entries(index.titles).filter(([key]) => !keys.length || keys.includes(key));
  assert.ok(entries.length, "No hay títulos con esa clave.");
  const ids = new Set();
  for (const [key, editions] of entries) {
    assert.match(key, /^(movie:\d+|tv:\d+:\d+:\d+)$/);
    for (const edition of editions) {
      assert.ok(!ids.has(edition.id), `Identificador repetido ${edition.id}`);
      ids.add(edition.id);
      for (const address of [edition.url, edition.evidence, ...(edition.subtitles || []).map(sub => sub.url)]) {
        const url = new URL(address);
        assert.ok(url.protocol === "https:" && !url.username && !url.password);
      }
      assert.ok(edition.quality >= 720 && edition.credit && edition.license);
      const started = performance.now();
      const userAgent = edition.requestHeaders?.["User-Agent"];
      try {
        const { stdout, stderr } = await exec(mpv, [
          "--no-config", "--vo=null", "--ao=null", "--frames=1", "--network-timeout=8",
          "--term-playing-msg=LUMA_FRAME ${width}x${height} ${audio-codec-name}",
          ...(userAgent ? [`--user-agent=${userAgent}`] : []),
          edition.url,
        ], { windowsHide:true, timeout:20000 });
        const match = (stdout+stderr).match(/LUMA_FRAME\s+(\d+)x(\d+)\s+([^\r\n]+)/);
        assert.ok(match, "El reproductor no confirmó un fotograma.");
        assert.ok(Number(match[1]) >= 1280 && Number(match[2]) >= 690,
          "La edición no alcanza la clase HD anunciada.");
        assert.doesNotMatch(match[3], /unavailable/i, "El reproductor no detectó audio.");
        console.log(edition.id, match[0], Math.round(performance.now()-started)+" ms");
      } catch (error) {
        console.error(edition.id, error.code ?? error.message);
        process.exitCode = 1;
      }
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
