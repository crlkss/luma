// Run from Luma Desktop's source folder with Node 22+ and the bundled media tools.
const {execFile} = require("node:child_process");
const {promisify} = require("node:util");
const path = require("node:path");
const {create} = require("../desktop/app/http-media.cjs");
const {contract} = require("../desktop/app/http-source.cjs");
const {inspectNetwork} = require("../desktop/app/alternate-audio.cjs");
const {probe: probeEbml} = require("../desktop/app/ebml-probe.cjs");
const exec = promisify(execFile);
const vendor = path.resolve(__dirname, "../desktop/vendor");
const mpv = process.env.LUMA_BENCH_MPV || path.join(vendor, "mpv/mpv.com");
const ffprobe = process.env.LUMA_BENCH_FFPROBE || path.join(vendor, "ffmpeg/ffprobe.exe");
const variants = {
  blender: "https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv",
  commons: "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm",
  peertube: "https://videos.domainepublic.net/static/streaming-playlists/hls/a64a0193-6cbd-4790-ba05-c5585ee4350e/81fc3979-4f0c-4763-8fea-0ccee7a0ba89-master.m3u8",
};

async function run(name, mode, duration) {
  const url = variants[name];
  if (!url) throw new Error("Selecciona blender, commons o peertube.");
  const relay = create();
  const lifetime = new AbortController();
  const started = performance.now();
  let prepared;
  let playlistsReused=0;
  try {
    if (mode !== "direct") {
      prepared = await relay.prepare({url,http:contract(url,name,{
        requestHeaders:name==="commons"?{"user-agent":"LumaMedia/1.0 (personal media player)"}:undefined,
      })}, AbortSignal.timeout(15000),lifetime.signal,{
        reuseOpeningResponse:mode==="reuse",
        decode:(address,format,signal)=>inspectNetwork(ffprobe,address,format,signal),
        probeEbml:(address,signal)=>probeEbml(ffprobe,address,signal,64*1024),
        onManifestReuse:()=>{playlistsReused++;},
      });
    }
    const {stdout,stderr} = await exec(mpv, [
      "--no-config","--vo=null","--ao=null","--cache=yes","--network-timeout=8",
      "--msg-time",
      "--term-playing-msg=LUMA_FRAME ${width}x${height} audio=${audio-codec-name}",
      ...(duration?["--length="+duration]:["--frames=1"]),
      prepared?.url||url,
    ], {timeout:(duration+25)*1000, windowsHide:true});
    const output = stdout+stderr;
    const frame=output.match(/\[\s*(\d+(?:\.\d+)?)\]\s*(?:\[[^\]]+\]\s*)?LUMA_FRAME (.+)/);
    if(!frame)throw new Error("mpv terminó sin confirmar el fotograma: "+output.slice(-650));
    const startupMs=(prepared?.verifyMs||0)+1000*Number(frame[1]);
    const tracks=(prepared?.metadata.streams||[]).map(({codec_type,codec_name,tags})=>[codec_type,codec_name,tags?.language]);
    console.log(JSON.stringify({name,mode,firstByteMs:prepared?.firstBytesMs??null,verifyMs:prepared?.verifyMs??null,
      startupMs:Math.round(startupMs),wallMs:Math.round(performance.now()-started),frame:frame[2].trim(),
      durationRequested:duration||undefined,tracks,range:prepared?.range,size:prepared?.totalBytes,playlistsReused}));
  } finally {
    lifetime.abort();
    relay.close();
  }
}

async function main(){
  const [name="commons", mode="reuse", duration="0", repetitions="1"]=process.argv.slice(2);
  if(!["direct","baseline","reuse"].includes(mode))throw new Error("Modo inválido.");
  for(let i=0;i<Number(repetitions);i++)await run(name,mode,Number(duration));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
