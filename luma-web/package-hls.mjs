import {execFileSync} from "node:child_process";
import {mkdtempSync, renameSync, rmSync, statSync} from "node:fs";
import {resolve} from "node:path";

const [file, directory, audio = "0"] = process.argv.slice(2);
if (!file || !directory || !/^\d{1,3}$/.test(audio)) {
  console.error("Uso: node luma-web/package-hls.mjs archivo.mkv carpeta-de-salida [índice-de-audio]");
  process.exit(1);
}

const input = resolve(file);
const output = resolve(directory);
if (!statSync(input).isFile()) throw Error("La entrada debe ser un archivo multimedia local.");
const info = JSON.parse(execFileSync("ffprobe", [
  "-v", "error", "-protocol_whitelist", "file", "-show_streams", "-of", "json", input,
], {encoding:"utf8"}));
const video = info.streams.find(stream=>stream.codec_type==="video" && !stream.disposition?.attached_pic);
const tracks = info.streams.filter(stream=>stream.codec_type==="audio");
const sound = tracks[Number(audio)];
if (!video) throw Error("El archivo no contiene video.");
if (tracks.length && !sound) throw Error("No existe ese índice de audio.");

const copyVideo = video.codec_name==="h264" && video.pix_fmt==="yuv420p" &&
  ["Constrained Baseline","Baseline","Main","High"].includes(video.profile);
const copyAudio = sound?.codec_name==="aac" && sound.profile==="LC";
const selected = ["-map", `0:${video.index}`, "-c:v", copyVideo?"copy":"libx264"];
if (!copyVideo) selected.push("-vf","pad=ceil(iw/2)*2:ceil(ih/2)*2","-pix_fmt","yuv420p",
  "-preset","fast","-crf","20","-force_key_frames","expr:gte(t,n_forced*2)");
if (sound) {
  selected.push("-map",`0:${sound.index}`,"-c:a",copyAudio?"copy":"aac");
  if (!copyAudio) selected.push("-ac","2","-b:a","160k");
}

// Stage completed VOD assets next to their final directory.
const staging = mkdtempSync(output + ".partial-");
try {
  execFileSync("ffmpeg", [
    "-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","file","-i",input,...selected,
    "-f","hls","-hls_time","2","-hls_playlist_type","vod","-hls_segment_type","fmp4",
    "-hls_flags","independent_segments","-hls_segment_filename","segment-%05d.m4s","index.m3u8",
  ], {cwd:staging,stdio:"inherit"});
  renameSync(staging,output);
  console.log(`${output} · video ${copyVideo?"copiado":"H.264"} · audio ${sound?copyAudio?"copiado":"AAC":"ausente"}`);
} catch(error) {
  rmSync(staging,{recursive:true,force:true});
  throw error;
}
