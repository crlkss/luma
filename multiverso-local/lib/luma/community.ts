import type {Media, Profile} from "../types";
import {familyRequest} from "./family-client";

export type CommunityMedia = Pick<Media,"id"|"type"|"title"> &
  Partial<Pick<Media,"year"|"poster"|"backdrop"|"imdb"|"metadataSource">> &
  {season?:number;episode?:number;seconds?:number};
type Person = Pick<Profile,"id"|"name"|"loginName"|"color"|"avatar">;
export type CommunityUser = Person & {bio?:string;bot?:boolean};
export type CommunityPerson = Person & {
  bio?:string; isFollowing:boolean; followers:number; following:number; watchlist?:CommunityMedia[];
};
export type CommunityPost = {
  id:string; text:string; createdAt:string; author:CommunityUser; media?:CommunityMedia;
  likes:number; liked:boolean; replies:number;
};
export type CommunityResponse = {
  visible?:boolean; listPublic?:boolean; bio?:string; posts?:CommunityPost[];
  person?:CommunityPerson; people?:CommunityUser[]; lumineTicket?:string; lumineReplies?:CommunityPost[];
};
type Operation = "status"|"feed"|"preferences"|"profile"|"people"|"follow"|"unfollow"|
  "publish"|"remove"|"like"|"unlike"|"thread";

export function communityMedia({id,type,title,year,poster,backdrop,imdb,metadataSource}:Media):CommunityMedia {
  return {id,type,title,year,poster,backdrop,imdb,metadataSource};
}

export async function communityRequest(profileId:string,operation:Operation,values:object={}):Promise<CommunityResponse> {
  const result=await familyRequest("community",{...values,profileId,operation});
  if (!result.community) throw new Error("Comunidad no está disponible en este momento.");
  return result.community;
}
