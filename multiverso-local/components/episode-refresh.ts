export function episodeHasAired(episode:{air_date?:string|null}, now=new Date()){
  const date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  return !episode.air_date||episode.air_date<=date;
}

export function watchEpisodeUpdates(refresh:()=>void){
  const check=()=>{if(document.visibilityState==="visible")refresh();};
  const timer=window.setInterval(check,60_000);
  window.addEventListener("focus",check);
  document.addEventListener("visibilitychange",check);
  return ()=>{
    window.clearInterval(timer);
    window.removeEventListener("focus",check);
    document.removeEventListener("visibilitychange",check);
  };
}
