type GlyphProps = { paused: boolean };

export function PlaybackGlyph({paused}: GlyphProps) {
  return <svg className="playback-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {paused
      ? <path d="M8 4.5 19.5 12 8 19.5Z" fill="currentColor" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round"/>
      : <g fill="currentColor"><rect x="5.5" y="3.75" width="4.5" height="16.5" rx="1.6"/><rect x="14" y="3.75" width="4.5" height="16.5" rx="1.6"/></g>}
  </svg>;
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
