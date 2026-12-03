import {mediaKey,type Episode,type Media,type Profile} from "../types";

export type Clock = {seconds: number; paused: boolean};
export type Party = Clock & {
  host: string; hostName: string; media: Media; playKey: string;
  updatedAt: number; serverTime: number; accepted: boolean; invited?:boolean; createdAt?:number;
};

export function partyMembers(profiles:Profile[],host:string) {
  return profiles.filter(item=>item.cloud&&item.id!==host&&item.locked);
}

export async function invitePartyMembers(profiles:Profile[],host:string,invite:(id:string)=>Promise<unknown>){
  const recipients=[...new Set(partyMembers(profiles,host).map(person=>person.id))];
  const results=await Promise.allSettled(recipients.map(invite));
  return {total:recipients.length,failed:results.filter(result=>result.status==="rejected").length};
}

export function partyTitle(media:Media,episode?:Episode) {
  if(media.type==="tv"&&(!episode||!Number.isInteger(episode.season_number)||!Number.isInteger(episode.episode_number)))
    throw new Error("Selecciona una temporada y un episodio para la sala.");
  const {id,type,title,imdb,originalTitle,originalLanguage,backdrop,poster,year,rating,platform}=media;
  return {publicRoom:true,playKey:mediaKey(media,episode?.season_number,episode?.episode_number),
    media:{id,type,title,imdb,originalTitle,originalLanguage,backdrop,poster,year,rating,platform,overview:"",
      ...(episode?{playbackEpisode:{id:episode.id,name:episode.name,season_number:episode.season_number,
        episode_number:episode.episode_number,overview:"",still_path:null}}:{})}};
}

export function partyCorrection(room: Party, current: Clock, elapsedMs: number, joined: boolean): Clock | undefined {
  if (![room.seconds, room.serverTime, room.updatedAt, current.seconds, elapsedMs].every(Number.isFinite)) return;
  const age = Math.max(0, (room.serverTime - room.updatedAt + Math.max(0, elapsedMs)) / 1000);
  const paused = room.paused || age > 15;
  const seconds = Math.max(0, room.seconds + (room.paused ? 0 : Math.min(15, age)));
  if (current.paused !== paused || Math.abs(current.seconds - seconds) > (joined || paused ? .28 : 1.25)) {
    return {seconds, paused};
  }
}
