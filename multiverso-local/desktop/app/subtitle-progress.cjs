const resolution = .1;
const recentFrames = 900;
const narrowLag = 240;
const wideLag = 3000;

function compareDialogue(lines, {start, activity, present}, maxLag = narrowLag) {
  if (!activity || activity.length < 75) return {};
  const count = activity.length;
  const midpoint = Math.floor(count / 2);
  const total = new Float64Array(count + 1);
  const observed = new Uint16Array(count + 1);
  const onsetCount = new Uint16Array(count + 1);
  const starts = [];
  for (let frame = 0; frame < count; frame++) {
    total[frame + 1] = total[frame] + activity[frame];
    observed[frame + 1] = observed[frame] + (present ? present[frame] : 1);
    const continuous = !present || (present[frame - 2] && present[frame - 1] && present[frame] && present[frame + 1]);
    if (frame >= 2 && continuous && activity[frame] >= .5 && activity[frame + 1] >= .5 &&
        activity[frame - 1] < .5 && activity[frame - 2] < .5) starts.push(frame);
    onsetCount[frame + 1] = starts.length;
  }
  const spans = [];
  for (const [a, b] of lines) {
    const from = Math.round((a - start) / resolution);
    const to = Math.round((b - start) / resolution);
    if (to < -maxLag || from > count + maxLag) continue;
    const last = spans.at(-1);
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
    else if (to > from) spans.push({from,to});
  }
  const evidence = {sampleSeconds:observed[count] * resolution, nearbyCues:spans.length, voiceWindows:starts.length, strategy:'coarse-fine-dialogue'};
  if (starts.length < 4 || spans.length < 4) return evidence;
  const previousStart = new Int32Array(count).fill(-count);
  const nextStart = new Int32Array(count).fill(count * 2);
  let prior = -count, next = count * 2;
  let front = 0, back = starts.length - 1;
  for (let i = 0; i < count; i++) {
    if (i === starts[front]) prior = starts[front++];
    if (count - i - 1 === starts[back]) next = starts[back--];
    previousStart[i] = prior;
    nextStart[count - i - 1] = next;
  }

  function score(lag, lo = 0, hi = count) {
    let covered = 0, matched = 0, overlap = 0, cues = 0;
    const length = observed[hi] - observed[lo];
    if (length < 35) return null;
    const voiced = total[hi] - total[lo];
    if (voiced < length * .10 || voiced > length * .87) return null;
    for (const {from,to} of spans) {
      const a = Math.max(lo, from + lag), b = Math.min(hi, to + lag);
      if (a >= b) continue;
      covered += observed[b] - observed[a];
      overlap += total[b] - total[a];
      const onset = from + lag;
      if (onset < lo + 2 || onset >= hi - 2 || (present && !present[onset])) continue;
      cues++;
      const distance = Math.min(onset - previousStart[onset], nextStart[onset] - onset);
      if (distance <= 3) matched++;
    }
    if (cues < (lo === 0 && hi === count ? 4 : 2) || covered < length * .10 || covered > length * .89) return null;
    const contrast = overlap / covered - (voiced - overlap) / (length - covered);
    const expected = Math.min(.6, (onsetCount[hi] - onsetCount[lo]) * 7 / length);
    const onsetScore = matched / cues - expected;
    return {lag,score:.73 * contrast + .27 * onsetScore,matched,cues};
  }

  const shallow = [];
  for (let lag = -maxLag; lag <= maxLag; lag += 4) shallow.push(score(lag));
  const peaks = shallow.filter((candidate, index) => candidate &&
    candidate.score >= (shallow[index - 1]?.score ?? -1) && candidate.score >= (shallow[index + 1]?.score ?? -1))
    .sort((a,b) => b.score - a.score).slice(0,12);
  const refined = new Map();
  for (const {lag} of peaks) {
    for (let shift = Math.max(-maxLag,lag-3); shift <= Math.min(maxLag,lag+3); shift++) {
      if (!refined.has(shift)) refined.set(shift, score(shift));
    }
  }
  const ranked = [...refined.values()].filter(Boolean).sort((a,b) => b.score - a.score);
  const best = ranked[0];
  const wide = maxLag > narrowLag;
  if (!best || best.score < (wide ? .53 : .49) || best.matched < (wide ? 6 : 4)) return evidence;
  const other = ranked.find(candidate => Math.abs(candidate.lag - best.lag) >= 7);
  const margin = best.score - (other?.score ?? 0);
  if (margin < (wide ? .15 : .11)) return {...evidence, confidenceState:'ambiguous', candidateGap:margin};
  const halves = [score(best.lag,0,midpoint),score(best.lag,midpoint,count)];
  if (!halves.every(section => section && section.score >= .31 && section.matched >= 2)) return evidence;
  const delay = Math.abs(best.lag) < 2 ? 0 : best.lag * resolution;
  return {...evidence,status:delay?'verified':'aligned',scope:'current-fragment',confidenceState:'provisional',
    delay,scale:1,confidence:best.score,candidateGap:margin,matchedCues:best.matched,
    evidence:halves.map((section,i)=>({at:start+i*midpoint*resolution,
      end:start+(i?count:midpoint)*resolution,delay,score:section.score,margin,used:true,source:'coarse-fine-dialogue'}))};
}

// Keep only voice support on the media clock. A missing frame is not silence.
function collectDialogue() {
  const frames = new Map();
  let lastSolve = 0;
  return (lines, {start, activity}, allowWide) => {
    if (!Number.isFinite(start) || !activity?.length) return;
    const first = Math.round(start / resolution);
    const end = first + activity.length;
    const lower = end - recentFrames;
    for (const frame of frames.keys()) if (frame < lower || frame >= end + 45) frames.delete(frame);
    let added = 0;
    for (let i = Math.max(0, lower - first); i < activity.length; i++) {
      const frame = first + i;
      if (frames.has(frame)) continue;
      frames.set(frame, activity[i]);
      added++;
    }
    lastSolve += added;
    if (frames.size < 150 || lastSolve < 25) return;
    lastSolve = 0;
    const left = Math.min(...frames.keys()), right = Math.max(...frames.keys());
    const activityWindow = new Float32Array(right - left + 1);
    const present = new Uint8Array(activityWindow.length);
    for (const [frame, support] of frames) {
      activityWindow[frame - left] = support;
      present[frame - left] = 1;
    }
    const sample = {start:left * resolution, activity:activityWindow, present};
    let result = compareDialogue(lines, sample);
    if (!result.status && allowWide && frames.size >= 300) result = compareDialogue(lines, sample, wideLag);
    return {...result, strategy:"accumulated-dialogue", evidence:result.evidence?.map(anchor=>({...anchor,source:"accumulated-dialogue"}))};
  };
}

// Only independent samples change the confidence of an existing estimate.
function recordAlignment(previous, result, sample) {
  if (!sample || !['verified','aligned'].includes(result.status) ||
      result.scope !== 'current-fragment' || !Number.isFinite(result.delay)) return previous;
  const region = {start:sample.start,end:sample.start+sample.length,delay:result.delay};
  const earlier = (previous?.regions || []).filter(item =>
    Math.min(item.end,region.end)-Math.max(item.start,region.start) <= 0);
  const nearest = earlier.sort((a,b)=>Math.abs(a.start-region.start)-Math.abs(b.start-region.start))[0];
  const different = earlier.find(item=>Math.abs(item.delay-region.delay)>=.85);
  if (nearest && Math.abs(nearest.delay-region.delay) <= .45) {
    return {confidenceState:different?'edition-mismatch':'locked',confirmedSegment:true,
      regions:[nearest,...(different?[different]:[]),region]};
  }
  if (nearest && Math.abs(nearest.delay-region.delay) >= .85) {
    const peers = earlier.filter(item=>Math.abs(item.delay-region.delay)<=.45);
    return {confidenceState:'edition-mismatch',confirmedSegment:peers.length>0,regions:[...peers.slice(0,2),nearest,region]};
  }
  if (!nearest && previous?.regions.some(item=>Math.abs(item.delay-region.delay)<=.45)) return previous;
  return {confidenceState:'provisional',regions:[...earlier.slice(0,3),region]};
}

module.exports = {collectDialogue,compareDialogue,recordAlignment};
