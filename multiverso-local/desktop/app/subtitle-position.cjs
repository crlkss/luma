'use strict';

// FFmpeg drops WebVTT cue placement. SubRip carries keypad alignment to libass.
// StreamSync keeps the original VTT and its timings.
function forMpv(text) {
  const position = /\bline:(8|50|92)%\s+position:(5|50|95)%\s+align:(?:start|center|end)\b/;
  if (!position.test(text)) return {extension:'.vtt', text};
  const stamp = value => (value.split(':').length === 2 ? '00:' + value : value).replace('.', ',');
  const cues = [];
  for (const block of text.replace(/\r\n?/g,'\n').split(/\n{2,}/)) {
    if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue;
    const lines = block.split('\n');
    const index = lines.findIndex(line => /^\s*[\d:.]+\s+-->\s+[\d:.]+/.test(line));
    if (index < 0) continue;
    const [start,end] = lines[index].trim().split(/\s+/).filter(item=>item!=='-->');
    const alignment = lines[index].match(position);
    const keypad = alignment ? ['92','50','8'].indexOf(alignment[1])*3 + 2 : 0;
    const body = lines.slice(index+1).join('\n').trim();
    if (body) {
      const tag=keypad ? '{\\an'+keypad+'}' : '';
      cues.push((cues.length+1)+'\n'+stamp(start)+' --> '+stamp(end)+'\n'+tag+body);
    }
  }
  return cues.length ? {extension:'.srt',text:cues.join('\n\n')+'\n'} : {extension:'.vtt',text};
}
module.exports = {forMpv};
