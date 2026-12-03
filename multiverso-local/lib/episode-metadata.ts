import type {Episode} from "./types";

const genericTitle=/^(?:episodio|episode|cap[ií]tulo)\s*\d+$/i;
const hasTitle=(episode:Episode)=>!!episode.name?.trim()&&!genericTitle.test(episode.name.trim());
const hasOverview=(episode:Episode)=>!!episode.overview?.trim();
export const needsEpisodeText=(episode:Episode)=>!hasTitle(episode)||!hasOverview(episode);

type Season = {episodes?:Episode[]};

export async function completeEpisodeText<T extends Season>(
  primary:T, load:(language:string)=>Promise<Season>, spanishFallback?:(episodes:Episode[])=>Promise<Episode[]>,
):Promise<T>{
  let episodes=primary.episodes;
  if(!Array.isArray(episodes)||!episodes.some(needsEpisodeText))return primary;
  for(const language of ["es-ES","en-US"]){
    if(language==="en-US"&&spanishFallback){
      episodes=await spanishFallback(episodes);
      if(!episodes.some(needsEpisodeText))break;
    }
    const alternative=await load(language).catch(()=>undefined);
    if(!Array.isArray(alternative?.episodes))continue;
    const byId=new Map(alternative.episodes.map(episode=>[episode.id,episode]));
    episodes=episodes.map(episode=>{
      if(!needsEpisodeText(episode))return episode;
      const match=byId.get(episode.id);
      if(!match||match.season_number!==episode.season_number||match.episode_number!==episode.episode_number)return episode;
      return {
        ...episode,
        name:!hasTitle(episode)&&hasTitle(match)?match.name:episode.name,
        overview:!hasOverview(episode)&&hasOverview(match)?match.overview:episode.overview,
      };
    });
    if(!episodes.some(needsEpisodeText))break;
  }
  return {...primary,episodes};
}

