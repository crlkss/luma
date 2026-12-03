const frameRate=track=>{
 if(Number.isFinite(track?.fps)&&track.fps>0)return track.fps;
 const parts=String(track?.avg_frame_rate||'').split('/').map(Number);
 return parts.length===2&&parts[1]>0?parts[0]/parts[1]:0;
};
exports.rates=function(reference,donor){
 const ref=Number(reference?.format?.duration),other=Number(donor?.format?.duration);
 const refFps=frameRate(reference?.streams?.find(t=>t.codec_type==='video'));
 const donorFps=frameRate(donor?.streams?.find(t=>t.codec_type==='video'));
 const candidates=[1];
 // A duration ratio is only a hypothesis; three separated audio anchors must confirm it.
 for(const rate of [25/24,24/25,25/(24000/1001),(24000/1001)/25,1001/1000,1000/1001]){
   if((ref>0&&other>0&&Math.abs(other/ref-rate)<.004)||
     (refFps>0&&donorFps>0&&Math.abs(refFps/donorFps-rate)<.0001))candidates.push(rate);
 }
 return candidates;
};
