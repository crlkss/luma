import {familyRequest} from "./family-client";

export type SocialGroup={id:string;name:string;owner:string;ownerName:string;accepted:boolean;direct?:boolean;peer?:SocialPerson;recent?:{id:string;at:string}[]};
export type SocialPerson={id:string;name:string;loginName?:string;color?:string;avatar?:string};
export type SharedEpisode={key:string;title:string;name:string};
export type SocialMessage={
  id:string;author:string;name:string;text:string;episode?:SharedEpisode;reply?:string;quote?:string;at:string;
  reactions?:{emoji:string;count:number;own:boolean}[];
};
type Response={group?:string;groups?:SocialGroup[];users?:SocialPerson[];messages?:SocialMessage[]};

export function socialRequest(profileId:string,action:string,values:object={}){
  return familyRequest("social-"+action,{...values,profileId}) as Promise<Response>;
}
