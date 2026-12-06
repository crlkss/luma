import {UserRound} from "lucide-react";
import type {Profile} from "@/lib/types";

export function ProfileAvatar({profile,className=""}:{profile?:Profile;className?:string}){
 const avatar=typeof profile?.avatar==="string"&&profile.avatar.length<=240_000&&
   /^data:image\/(?:webp|png);base64,[a-z0-9+/]+=*$/i.test(profile.avatar)?profile.avatar:null;
 const color=typeof profile?.color==="string"&&/^#[0-9a-f]{6}$/i.test(profile.color)?profile.color:"#292929";
 return <span className={`profile-avatar ${className}`} style={{backgroundColor:color}}>
   {avatar?<img src={avatar} alt="" decoding="async"/>:<UserRound className="profile-avatar-symbol" aria-hidden="true"/>}
 </span>;
}

