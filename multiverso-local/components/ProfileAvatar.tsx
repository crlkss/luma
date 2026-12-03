import {UserRound} from "lucide-react";
import type {Profile} from "@/lib/types";

export function ProfileAvatar({profile,className=""}:{profile?:Profile;className?:string}){
 return <span className={`profile-avatar ${className}`} style={{backgroundColor:profile?.color||"#292929"}}>
   {profile?.avatar?<img src={profile.avatar} alt=""/>:<UserRound className="profile-avatar-symbol" aria-hidden="true"/>}
 </span>;
}

