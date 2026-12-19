import glyphs from "@/lib/luma/playback-glyphs.json";

export type PlaybackSymbol=keyof typeof glyphs;

export function PlayerGlyph({name,size=24}:{name:PlaybackSymbol;size?:number}){
  const filled=name==="play"||name==="pause";
  return <svg className="luma-player-glyph" width={size} height={size} viewBox="0 0 24 24"
    aria-hidden="true" focusable="false">
    <path d={glyphs[name]} fill={filled?"currentColor":"none"} stroke={filled?"none":"currentColor"}
      strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

export function PlaybackGlyph({paused}:{paused:boolean}){
  return <span className="playback-glyph"><PlayerGlyph name={paused?"play":"pause"}/></span>;
}

export function VolumeGlyph({level}: {level: number}) {
  const audible = level > 0;
  return <svg className="volume-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M3 9h3l5-4v14l-5-4H3z"/>
    <path className="volume-wave" d="M14.5 8.8a5 5 0 0 1 0 6.4" style={{opacity:audible?1:0,scale:audible?1:.55}}/>
    <path className="volume-wave" d="M17.5 5.6a9 9 0 0 1 0 12.8" style={{opacity:Math.max(0,Math.min(1,(level-.28)*2.8)),scale:.58+.42*level}}/>
    <path className="volume-wave" d="m15 9 5 6m0-6-5 6" style={{opacity:audible?0:1,scale:audible?.65:1}}/>
  </svg>;
}
