"use client";
import {useState,ComponentProps} from "react";
import WebPlayer from "./Player";
import NativePlayer from "./NativePlayer";
export default function Playback(props:ComponentProps<typeof WebPlayer>){
 const [native,setNative]=useState(()=>typeof window!=="undefined"&&!!(window as any).multiversoDesktop);
 return native?<NativePlayer {...props} onWeb={()=>setNative(false)}/>:<WebPlayer {...props}/>;
}
