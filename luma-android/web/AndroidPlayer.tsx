import { useEffect, useRef, useState, type ComponentProps } from "react";
import type Playback from "@/components/Playback";
import { readTrackSettings, resolveTrackSettings } from "@/components/TrackSettings";
import { native } from "./native";

type Props = ComponentProps<typeof Playback>;
export default function AndroidPlayer(props: Props) {
    const latest = useRef(props);
    latest.current = props;
    const started = useRef(false);
    const retry = useRef<() => Promise<void>>(start);
    const [error,setError] = useState("");
    const [pending,setPending] = useState(true);

    async function start() {
        if(document.documentElement.classList.contains("luma-tv"))
            window.dispatchEvent(new CustomEvent("luma:tv-diagnostic",{detail:"player-opening"}));
        retry.current = start;
        const current = latest.current;
        setPending(true);
        setError("");
        try {
            const preferences=readTrackSettings(current.profile);
            const audioLanguages=resolveTrackSettings(preferences.audio,current.media.originalLanguage);
            const subtitleLanguages=resolveTrackSettings(preferences.subtitles,current.media.originalLanguage);
            const click=performance.getEntriesByName("luma-play-request","mark").at(-1);
            const result = await native.play({
                media:current.media, candidates:current.sources, profile:current.profile, playKey:current.playKey,
                audioLanguages,subtitleLanguages,
                searchElapsedMs:click?Math.round(performance.now()-click.startTime):undefined,
                resume:current.resume, preferred: current.preferredSourceId,
                party:current.party ? {room:current.party.room,hosting:current.party.hosting} : undefined,
                interfaceSounds:localStorage.getItem("prisma:sound-effects")!=="off",
            });
            if (result.progress) current.onProgress?.(result.progress);
            if (result.nextEpisode && current.onSelectEpisode) {
                const prepared = current.nextEpisode?.episode;
                const episode = prepared?.episode_number === result.nextEpisode && prepared.season_number === result.nextSeason ? prepared : {
                    id:result.nextEpisode,
                    season_number:result.nextSeason ?? 1,
                    episode_number:result.nextEpisode,
                    name:"Episodio "+result.nextEpisode,
                    overview:"",
                    still_path:null,
                };
                retry.current = () => changeEpisode(current,episode);
                await retry.current();
            } else current.onClose();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "No se pudo abrir el reproductor.");
            setPending(false);
        }
    }

    async function changeEpisode(current: Props, episode: Parameters<NonNullable<Props["onSelectEpisode"]>>[0]) {
        setPending(true);
        setError("");
        try {
            await current.onSelectEpisode?.(episode);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "No se pudo abrir el episodio.");
            setPending(false);
        }
    }

    useEffect(()=>{
        if(started.current || !props.sources.length)return;
        started.current=true;
        void start();
    },[props.sources]);
    useEffect(()=>{
        const back=(ev:KeyboardEvent)=>{if(ev.key==="Escape"){ev.preventDefault();latest.current.onClose();}};
        window.addEventListener("keydown",back);
        return ()=>window.removeEventListener("keydown",back);
    },[]);

    return <section className="android-player-opening" role="status" aria-live="polite">
        <button className="android-player-back" onClick={props.onClose}>← <span>Volver</span></button>
        {pending ? <span className="android-loading-dots" aria-label="Abriendo reproductor"><i/><i/><i/></span> :
            <div><p>{error}</p><button onClick={()=>void retry.current()}>Reintentar</button></div>}
    </section>;
}

