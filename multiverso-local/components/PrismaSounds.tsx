"use client";

import {useEffect} from "react";
import type {ChatSound} from "@/lib/luma/chat";

/** Tiny synthesized interface sounds; no audio assets or network requests. */
export default function PrismaSounds({quietStart=false}:{quietStart?:boolean}={}) {
  useEffect(()=>{
    let context:AudioContext|undefined;
    let startupPlayed=false;
    const mountedAt=performance.now();
    const enabled=()=>{
      try{return localStorage.getItem("prisma:sound-effects")!=="off";}catch{return true;}
    };
    const getContext=()=>{
      if(context)return context;
      const AudioCtor=window.AudioContext||
        (window as Window&typeof globalThis&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
      if(!AudioCtor)return undefined;
      context=new AudioCtor();
      return context;
    };
    const tone=(frequency:number,duration:number,volume:number,delay=0)=>{
      const audio=getContext();
      if(!audio||audio.state!=="running")return;
      const oscillator=audio.createOscillator();
      const gain=audio.createGain();
      const start=audio.currentTime+delay;
      oscillator.type="sine";
      oscillator.frequency.setValueAtTime(frequency,start);
      gain.gain.setValueAtTime(.0001,start);
      gain.gain.exponentialRampToValueAtTime(volume*1.85,start+.004);
      gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start+duration+.01);
      oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
    };
    const startup=()=>{
      if(startupPlayed||!enabled())return false;
      const audio=getContext();
      if(!audio||audio.state!=="running")return false;
      startupPlayed=true;
      tone(261.63,.32,.013);
      tone(392,.30,.009,.075);
      tone(523.25,.37,.012,.145);
      return true;
    };

    // Play on launch where Chromium permits it; if autoplay is gated, the
    // first interaction within a few seconds gently unlocks the launch cue.
    if(!quietStart)try{
      const audio=getContext();
      if(audio){
        if(audio.state==="running")startup();
        else void audio.resume().then(startup).catch(()=>{});
      }
    }catch{}

    const onClick=(event:MouseEvent)=>{
      const node=event.target as Element|null;
      if(!node?.closest)return;
      if(node.closest(".cinema-player,.native-cinema,.video-js,[data-player-controls]")&&!node.closest(".luma-room-tools"))return;
      const control=node.closest("button,[role=button]");
      if(!control||control.matches(":disabled,[aria-disabled=true]")||!enabled())return;
      const isTab=!!control.closest(".prisma-nav-links");
      if(isTab&&control.getAttribute("aria-current")==="page")return;
      if(quietStart&&!event.isTrusted)return;
      const startupDue=!quietStart&&!startupPlayed&&performance.now()-mountedAt<9000;
      const playControl=()=>{
        if(startupDue){startup();return;}
        if(isTab){tone(523,.065,.006);tone(659,.075,.004,.028);}
        else {tone(330,.05,.006);tone(660,.065,.003,.008);}
      };
      const audio=getContext();
      if(!audio)return;
      if(audio.state==="running"){playControl();return;}
      void audio.resume().then(playControl).catch(()=>{});
    };
    const cues:Record<ChatSound,number[]>={message:[659,880],invite:[392,523,659],send:[587],reaction:[784,1047],depart:[392,293],join:[523,659]};
    const onChat=(event:Event)=>{
      const sound=(event as CustomEvent<ChatSound>).detail;
      if(!enabled()||!cues[sound])return;
      cues[sound].forEach((frequency,index)=>tone(frequency,.102,.015,index*.055));
    };
    const unlock=(event:PointerEvent)=>{
      if(context?.state==="running")return;
      const node=event.target;
      if(quietStart&&!(node instanceof Element&&node.closest("button,[role=button]")))return;
      if(enabled())void getContext()?.resume().catch(()=>{});
    };
    const onRelease=()=>{
      if(!enabled())return;
      const audio=getContext();
      if(!audio)return;
      const chord=()=>{tone(392,.15,.010);tone(587.33,.18,.009,.07);tone(783.99,.20,.007,.15);};
      if(audio.state==="running")chord();
      else void audio.resume().then(chord).catch(()=>{});
    };
    document.addEventListener("pointerdown",unlock,{passive:true,capture:true});
    document.addEventListener("click",onClick,true);
    window.addEventListener("luma:chat-sound",onChat);
    window.addEventListener("luma:release-sound",onRelease);
    return()=>{
      document.removeEventListener("pointerdown",unlock,true);
      document.removeEventListener("click",onClick,true);
      window.removeEventListener("luma:chat-sound",onChat);
      window.removeEventListener("luma:release-sound",onRelease);
      void context?.close().catch(()=>{});
    };
  },[quietStart]);

  return null;
}
