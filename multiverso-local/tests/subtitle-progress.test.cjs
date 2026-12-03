const assert = require('node:assert/strict');
const test = require('node:test');
const {collectDialogue,compareDialogue,recordAlignment} = require('../desktop/app/subtitle-progress.cjs');
const {localAlignment,alignSpeechStarts} = require('../desktop/app/subtitle-sync.cjs');

const dialogue = [[1,1.8],[2.6,3.8],[4.4,5.1],[7.4,8.4],[9.2,10.6],[12,12.9],[13.7,14.1]];
const frame = seconds => Math.round(seconds*10);
function voice(intervals,length=16){
  const activity = new Uint8Array(frame(length));
  for(const [start,end] of intervals)activity.fill(1,frame(start),frame(end));
  return activity;
}
const absolute = (intervals,start,offset) => intervals.map(([a,b])=>[a+start-offset,b+start-offset]);

test('coarse search recovers out-of-range and ordinary offsets in scenes with dialogue',()=>{
  const before=[],after=[];
  const cpu=process.cpuUsage();
  const rss=process.memoryUsage().rss;
  const started=performance.now();
  for(const [index,delay] of [0,3.2,-4.5,18,-19.7].entries()){
    const start=43+32*index;
    const sample={start,length:16,activity:voice(dialogue)};
    const lines=absolute(dialogue,start,delay);
    const old=localAlignment(lines,sample,2)||alignSpeechStarts(lines,sample);
    const now=compareDialogue(lines,sample);
    if(now.delay!==undefined)assert.ok(Math.abs(now.delay-delay)<=.1,JSON.stringify(now));
    assert.equal(now.status,delay?'verified':'aligned',JSON.stringify(now));
    assert.equal(now.confidenceState,'provisional');
    before.push(typeof old?.delay==='number'?Math.abs(old.delay-delay):null);
    after.push(Math.abs(now.delay-delay));
  }
  const cost=process.cpuUsage(cpu);
  console.log('PRISMA_PROGRESS_FIXTURE',JSON.stringify({before,after,wallMs:performance.now()-started,
    cpuMs:(cost.user+cost.system)/1000,rssDeltaKiB:(process.memoryUsage().rss-rss)/1024}));
});

test('silence, sparse speech, foreign captions and repeating alternative matches receive no correction',()=>{
  const start=70;
  const lines=absolute(dialogue,start,0);
  assert.equal(compareDialogue(lines,{start,activity:voice([])}).status,undefined);
  assert.equal(compareDialogue(lines,{start,activity:voice(dialogue.slice(0,3))}).status,undefined);
  assert.equal(compareDialogue(absolute([[1,4],[4.2,7],[9,11],[11.3,12.8]],start,0),
    {start,activity:voice(dialogue)}).status,undefined);
  const repeated=[...lines,...absolute(dialogue,start,-19)].sort((a,b)=>a[0]-b[0]);
  const result=compareDialogue(repeated,{start,activity:voice(dialogue)});
  assert.equal(result.confidenceState,'ambiguous',JSON.stringify(result));
  assert.equal(result.status,undefined);
});

test('only independent regions lock, and a new cut must be corroborated before changing its delay',()=>{
  const verify=(prior,start,delay)=>recordAlignment(prior,{status:'verified',scope:'current-fragment',delay},{start,length:16});
  const pending=verify(null,65,3.2);
  assert.equal(pending.confidenceState,'provisional');
  assert.equal(verify(pending,69,3.2),pending);
  const locked=verify(pending,100,3.3);
  assert.equal(locked.confidenceState,'locked');
  const cut=verify(locked,160,-4.5);
  assert.equal(cut.confidenceState,'edition-mismatch');
  assert.equal(cut.confirmedSegment,false);
  const confirmed=verify(cut,190,-4.5);
  assert.equal(confirmed.confidenceState,'edition-mismatch');
  assert.equal(confirmed.confirmedSegment,true);
  assert.equal(verify(confirmed,53,3.2).confidenceState,'edition-mismatch');
});

test('sparse windows accumulate on the media clock without counting repeats or gaps',()=>{
  const sections=[{start:115,dialogue:[[1,2.4],[3.3,4.4],[7.9,9.6]]},
    {start:133,dialogue:[[2.2,3.5],[6.6,8.4],[11.3,13.1]]}];
  const lines=sections.flatMap(({start,dialogue})=>absolute(dialogue,start,3.2));
  const observe=collectDialogue();
  for(const {start,dialogue} of sections)assert.equal(compareDialogue(lines,{start,activity:voice(dialogue)}).status,undefined);
  const first={start:sections[0].start,activity:voice(sections[0].dialogue)};
  assert.equal(observe(lines,first).status,undefined);
  assert.equal(observe(lines,first),undefined);
  const answer=observe(lines,{start:sections[1].start,activity:voice(sections[1].dialogue)});
  assert.equal(answer.status,"verified",JSON.stringify(answer));
  assert.ok(Math.abs(answer.delay-3.2)<=.1);
  assert.equal(answer.sampleSeconds,32);
});

test('wide matching is gated by duration and rejects repeated cues even across separate sections',()=>{
  const second=[[.9,2.25],[5.1,6.8],[8.6,9.5],[12,14.5],[14.9,15.5]];
  const start=480,delta=-267.4;
  const lines=[...absolute(dialogue,start,delta),...absolute(second,start+20,delta)];
  const a={start,activity:voice(dialogue)}, b={start:start+20,activity:voice(second)};
  const observe=collectDialogue();
  assert.equal(observe(lines,a,true).status,undefined);
  const result=observe(lines,b,true);
  assert.equal(result.status,"verified",JSON.stringify(result));
  assert.ok(Math.abs(result.delay-delta)<=.11);
  const ambiguous=collectDialogue();
  const duplicate=[...lines,...lines.map(([a,b])=>[a-15,b-15])].sort((x,y)=>x[0]-y[0]);
  ambiguous(duplicate,a,true);
  assert.equal(ambiguous(duplicate,b,true).status,undefined);
});
