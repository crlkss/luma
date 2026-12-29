let loading:Promise<typeof import("video.js")>|undefined;
let core:Promise<typeof import("video.js")>|undefined;

export function loadVideoJS(webCore=false){
  // Luma Web opens the gateway using native HLS or its dedicated hls.js
  // adapter. Loading the separate VHS engine again adds a large cold bundle.
  if(webCore)return core??=import("video.js/dist/alt/video.core.min.js").catch(error=>{core=undefined;throw error;});
  return loading??=import("video.js").catch(error=>{loading=undefined;throw error;});
}
