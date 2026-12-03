const assert = require("node:assert/strict");
const { rename, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { verifyEdition } = require("./verify.cjs");
const index = require("./index.json");

const origin = "https://video.blender.org";
// Each row connects an exact release to its TMDB ID. Search results may include trailers and making-of videos.
const films = [
  { tmdb:10378, title:"Big Buck Bunny (60 fps)", uuid:"6402b77c-b61f-4a06-96ca-c8420a2becf4", duration:634,
    quality:1080, height:1080, license:"CC BY", attributionId:1 },
  { tmdb:45745, title:"Sintel", uuid:"0eb052d0-fd51-43e6-aa33-ecdbf77a5d40", duration:888,
    quality:1080, height:818, license:"CC BY 3.0", evidence:"https://durian.blender.org/about/", languages:["en"] },
  { tmdb:593048, title:"Spring", uuid:"3d95fb3d-c866-42c8-9db1-fe82f48ccb95", duration:464,
    quality:1080, height:804, license:"CC BY", attributionId:1 },
  { tmdb:406956, title:"Caminandes: Llamigos", uuid:"23f3ef79-15dc-44c5-aa45-cf92e78a4509", duration:150,
    quality:1080, height:1080, license:"CC BY", attributionId:1 },
  { tmdb:420577, title:"Glass Half", uuid:"64222c8a-c4c7-4b3b-9850-7fb2078edcf6", duration:193,
    quality:1080, height:1080, license:"CC BY", attributionId:1 },
];

async function getEdition(film) {
  const started = performance.now();
  const response = await fetch(`${origin}/api/v1/videos/${film.uuid}`, {
    redirect:"error", signal:AbortSignal.timeout(10_000),
  });
  assert.ok(response.ok, `${film.title} devolvió HTTP ${response.status}.`);
  const video = await response.json();
  const lookupMs = Math.round(performance.now() - started);
  assert.ok(video.uuid === film.uuid && video.isLocal === true && video.account?.name === "blender" &&
    video.channel?.name === "blender_open_movies" && video.privacy?.id === 1 && video.nsfw === false &&
    video.isLive === false && video.downloadEnabled === true && Math.abs(video.duration - film.duration) <= 3,
  `La ficha de ${film.title} ya no coincide con la película autorizada.`);
  if (film.attributionId) assert.equal(video.licence?.id, film.attributionId, `Cambió la licencia de ${film.title}.`);
  const file = video.files?.find(item => item.resolution?.id === film.height && item.fps > 0);
  assert.ok(file && Number.isSafeInteger(file.size) && file.size > 0, `No hay un MP4 HD para ${film.title}.`);
  const url = new URL(file.fileUrl);
  assert.ok(url.origin === origin && !url.search && !url.hash && url.pathname.startsWith("/object-storage/web_videos/") &&
    url.pathname.endsWith(".mp4"), `El archivo de ${film.title} salió del alojamiento oficial.`);

  const edition = {
    id:`blender-peertube-${film.tmdb}`, name:`${film.title} · ${film.quality}p · Blender Video`,
    origin:"blender-peertube", url:url.href, quality:film.quality, sizeBytes:file.size,
    languages:film.languages || [], credit:"Blender Foundation / Blender Studio",
    license:film.license, evidence:film.evidence || `${origin}/w/${film.uuid}`,
  };
  const { frame, ms } = await verifyEdition(edition);
  console.log(film.title, `${lookupMs} ms API`, frame, `${ms} ms vídeo`);
  return [film, edition];
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(args.length === 0 || (args.length === 1 && args[0] === "--write"), "Usa --write para actualizar el índice.");
  const editions = [];
  for (const film of films) editions.push(await getEdition(film));
  if (!args.length) return;
  for (const [film, edition] of editions) {
    const key = `movie:${film.tmdb}`;
    index.titles[key] = [...(index.titles[key] || []).filter(item => item.id !== edition.id), edition];
  }
  const target = path.join(__dirname, "index.json");
  await writeFile(`${target}.tmp`, JSON.stringify(index, null, 2) + "\n");
  await rename(`${target}.tmp`, target);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
