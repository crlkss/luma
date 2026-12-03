let loading:Promise<typeof import("video.js")>|undefined;
export function loadVideoJS(){return loading??=import("video.js").catch(error=>{loading=undefined;throw error;});}
