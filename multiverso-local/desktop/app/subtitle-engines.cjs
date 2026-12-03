const fs = require('node:fs/promises');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {run} = require('./media-process.cjs');

const padding = 12;
const sampleBytesPerSecond = 16000;
const stamp = seconds => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23).replace('.', ',');

function wave(pcm) {
  const dataLength = pcm.length + 2 * padding * sampleBytesPerSecond;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(sampleBytesPerSecond, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataLength, 40);
  pcm.copy(buffer, 44 + padding * sampleBytesPerSecond);
  return buffer;
}

function time(mark) {
  return mark.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

function ffsubsyncOffset(text, captions) {
  const offsets = [...text.matchAll(/(\d+:\d{2}:\d{2}[,.]\d{3})[^\r\n]*\r?\nPrisma cue (\d+)\b/g)]
    .flatMap(match => {
      const original = captions[Number(match[2]) - 1];
      return original ? [time(match[1]) - original[0]] : [];
    }).sort((a,b) => a-b);
  const center = offsets[Math.floor(offsets.length / 2)];
  return offsets.length >= 3 && offsets.every(value => Math.abs(value - center) <= .035) ? center : null;
}

// WebRTC reads the same captured PCM that is passed to the two aligners.
const vadScript = `import sys, webrtcvad
pcm = sys.stdin.buffer.read()
detector = webrtcvad.Vad(2)
frames = [detector.is_speech(pcm[i:i+320], 8000) for i in range(0, len(pcm)-319, 320)]
sys.stdout.write("".join(str(sum(frames[i:i+5])) for i in range(0, len(frames)-4, 5)))
`;

async function detectPlaybackVoice(pcm,length,vendor,signal){
 if(!vendor)return;
 const task=AbortSignal.any([signal,AbortSignal.timeout(1100)]);
 const data=await run(path.join(vendor,'ffsubsync','python.exe'),['-B','-c',vadScript],task,2048,undefined,pcm).catch(()=>null);
 signal.throwIfAborted();
 const mask=data?.toString('ascii')||'';
 if(!/^[0-5]+$/.test(mask)||Math.abs(mask.length-Math.floor(length*10))>1)return;
 return {
   activity:Uint8Array.from(mask,value=>Number(value)>=2),
   support:Float32Array.from(mask,value=>Number(value)/5),
 };
}

async function playbackEvidence({pcm, start, length, lines, vendor, ffmpeg, signal}) {
  if (!vendor || !ffmpeg) return {suggestions:[]};
  const origin = start - padding;
  const duration = length + 2 * padding;
  const captions = lines.filter(([a,b]) => a >= origin && b <= origin + duration)
    .map(([a,b]) => [a-origin, b-origin]);
  if (captions.length < 3) return {suggestions:[]};
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'prisma-sync-engines-'));
  const audio = path.join(directory, 'capture.wav');
  const input = path.join(directory, 'input.srt');
  const output = path.join(directory, 'ffsubsync.srt');
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6500)]);
  try {
    const text = captions.map(([a,b],index) =>
      `${index+1}\n${stamp(a)} --> ${stamp(b)}\nPrisma cue ${index+1}\n\n`).join('');
    await Promise.all([fs.writeFile(audio,wave(pcm),{signal:deadline}), fs.writeFile(input,text,{signal:deadline})]);
    const python = path.join(vendor,'ffsubsync','python.exe');
    const engines = await Promise.allSettled([
      // LAPSE's file-oriented defaults require ten cues. Here it only proposes
      // an offset for the short capture and Prisma verifies it independently.
      run(path.join(vendor,'lapse','lapse.exe'),
        [audio,input,'nosplit','--force','--dry-run','--json','--no-cache','--threads','1'], deadline, 65536)
        .then(stdout => {
          const result = JSON.parse(stdout.toString('utf8'));
          return result.verdict === 'solid' && Math.abs(result.ratio - 1) < .001 ?
            {source:'lapse', delay:result.offset_ms/1000} : null;
        }),
      run(python,
        ['-B','-c','from ffsubsync.ffsubsync import main; raise SystemExit(main())',
          audio,'-i',input,'-o',output,'--no-fix-framerate',
          '--max-offset-seconds',String(padding),'--vad','webrtc','--ffmpeg-path',path.dirname(ffmpeg)], deadline, 65536)
        .then(async () => ({source:'ffsubsync',delay:ffsubsyncOffset(await fs.readFile(output,'utf8'),captions)})),
    ]);
    signal.throwIfAborted();
    const suggestions = engines.flatMap(result => result.status==='fulfilled' && Number.isFinite(result.value?.delay) &&
      Math.abs(result.value.delay)<=padding ? [result.value] : []);
    return {suggestions};
  } finally {
    await Promise.all([audio,input,output].map(file=>fs.unlink(file).catch(()=>{})));
    await fs.rmdir(directory).catch(()=>{});
  }
}

module.exports = {playbackEvidence,detectPlaybackVoice};
