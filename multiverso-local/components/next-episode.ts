import type { Episode, Media, Source } from "@/lib/types";
import {metadataPath} from "@/lib/types";
import {episodeHasAired} from "./episode-refresh";

export type NextEpisode = {
  episode: Episode;
  loadSources: () => Promise<Source[]>;
  markPrepared: (sourceId: string) => void;
  play: () => Promise<void>;
};

export async function findNextEpisode(media: Media, playKey: string, signal: AbortSignal) {
  const [, , seasonText, episodeText] = playKey.split(":");
  const season = Number(seasonText), episode = Number(episodeText);
  if(media.type!=="tv"||!Number.isInteger(season)||!Number.isInteger(episode)||episode<1)return null;
  const load = async (number: number): Promise<Episode[]> => {
    const response=await fetch(metadataPath(`/api/season/${media.id}/${number}`,media),{signal,cache:"no-store"});
    if(!response.ok)throw new Error("No se pudo consultar la temporada");
    const data=await response.json();
    return ((data.episodes||[]) as Episode[]).filter(item=>episodeHasAired(item));
  };
  const current=(await load(season)).filter(item=>item.episode_number>episode)
    .sort((a,b)=>a.episode_number-b.episode_number);
  if(current.length)return current[0];
  const latest=await fetch(metadataPath(`/api/detail/tv/${media.id}`,media),{signal,cache:"no-store"})
    .then(response=>response.ok?response.json():null).catch(()=>null);
  signal.throwIfAborted();
  const knownSeasons:NonNullable<Media["seasons"]>=latest?.seasons||media.seasons||[];
  const seasons=[...knownSeasons].filter(item=>item.season_number>season&&item.episode_count>0)
    .sort((a,b)=>a.season_number-b.season_number);
  for(const item of seasons){
    const next=(await load(item.season_number)).filter(item=>item.episode_number>0)
      .sort((a,b)=>a.episode_number-b.episode_number);
    if(next.length)return next[0];
  }
  return null;
}
