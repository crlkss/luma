import { homeDiscoveryCategories } from "@desktop/home-discovery";
import { compareSources, diversifySources } from "@desktop/source-ranking";
import {cineHackExternal} from "@desktop/cinehack";
import { sourceMetadata } from "@desktop/source-metadata";
import { trackLanguage } from "@desktop/track-language.cjs";
import {plexChild, plexEditions, plexMatches} from "@desktop/luma/plex";
import {describeAddonManifest, requireHttpAddon, nuvioManifestUrl, nuvioRepositories} from "@desktop/luma/addon-manifest";
import {subsenseItems, subsenseRequest} from "@desktop/luma/subsense";
import {subtitleVtt} from "@desktop/subtitles";
import { playbackSourceLabel } from "@desktop/luma/playback-labels";
import { latestByTitle, isFinished } from "@desktop/watch-progress";
import { tasteSeeds, recommendationRows } from "@desktop/recommendations";
import { partyCorrection } from "@desktop/luma/together";
import { playbackSkip, episodeCue } from "@desktop/luma/skip";
import { createExtensionRegistry, skipQuery } from "@desktop/luma/sdk";
import { lookupPlaybackSegments } from "@desktop/playback-segment-sources";
import { selectEpisodeFile, explicitlyWrongEpisode } from "@desktop/../desktop/app/episode-file.cjs";

Object.assign(globalThis, {
    lumaContract: (name: string, json: string) => {
        const args = JSON.parse(json);
        let result;
        switch (name) {
            case "subsense-request": result=subsenseRequest(args[0],args[1]??undefined,args[2]??undefined)??null;break;
            case "subsense-items": result=subsenseItems(args[0]).filter(item=>!item.forced);break;
            case "subtitle-vtt": result=subtitleVtt(args[0]);break;
            case "nuvio-repository": {
                const entry=nuvioRepositories.find(item=>item.id===args[0]);
                result=entry?nuvioManifestUrl(entry.repository):null;
                break;
            }
            case "addon-manifest-info": result=describeAddonManifest(args[0]);break;
            case "addon-manifest-check": {
                try { result=requireHttpAddon(args[0],args[1] === true); }
                catch(error){result={error:(error as Error).message};}
                break;
            }
            case "track-languages": result = args[0].map(({language,label})=>trackLanguage(language,label)); break;
            case "plex-matches": result=plexMatches(args[0],args[1]);break;
            case "plex-child": result=plexChild(args[0],args[1],args[2],args[3]??undefined)??null;break;
            case "plex-editions": result=plexEditions(args[0],args[1],"Plex · Biblioteca compartida");break;
            case "source-labels": result = args[0].map(source=>{
                const details=playbackSourceLabel({...source,languages:[]});
                return {...details, languages:source.languages||[]};
            }); break;
            case "rank": {
                const [sources,type,maxQuality,language,season,episode] = args;
                const wrongFile = source=>type==="tv"&&source.filename&&explicitlyWrongEpisode(source.filename,season,episode);
                result = sources.sort((a,b)=>
                    Number(Boolean(wrongFile(a)))-Number(Boolean(wrongFile(b)))||
                    compareSources(a,b,type,maxQuality,language));
                break;
            }
            case "diverse-sources": result=diversifySources(args[0]);break;
            case "wrong-episode": result=explicitlyWrongEpisode(args[0],args[1],args[2]);break;
            case "cinehack-external": result=args[0].map((stream:any)=>!!stream&&cineHackExternal(stream));break;
            case "stream-metadata": result = args[0].map(stream=>{
                if(!stream)return {};
                const metadata=sourceMetadata(stream);
                const declared=Array.isArray(stream.languages)?stream.languages.slice(0,12)
                    .filter((code:unknown)=>typeof code==="string"&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(code))
                    .map((code:string)=>trackLanguage(code)):[];
                return {...metadata,languages:[...new Set([...(metadata.languages??[]),...declared])]};
            }); break;
            case "media-file": {
                const [files,source,position] = args;
                const features = files.filter(file=>!/(?:^|[\\/ ._-])(?:sample|trailer|extras?|featurettes?)(?:$|[\\/ ._-])/i.test(file.name));
                const selected = selectEpisodeFile(features,source,position);
                const single = features.length===1 ? features[0] : null;
                result = selected?.index ?? (position.episode === undefined
                    ? features.reduce((best,file)=>!best||file.size>best.size?file:best,null)?.index
                    : single&&!explicitlyWrongEpisode(single.name,position.season,position.episode,source.episodeNumbering)
                        ? single.index : null);
                break;
            }
            case "collections": result = homeDiscoveryCategories; break;
            case "progress": result = latestByTitle(args[0]).filter(item => !isFinished(item, item.media.type)); break;
            case "recommend": {
                const seeds = tasteSeeds(args[0], args[1], args[2]);
                const catalog = args[3];
                result = recommendationRows(seeds, seeds.map(({media}) => catalog.filter(item =>
                    item.type === media.type && item.genres.some(genre => media.genres?.includes(genre)))), args[0]);
                break;
            }
            case "party": result = partyCorrection(args[0], args[1], args[2], args[3]); break;
            case "skip": result = playbackSkip(args[0], args[1], args[2]); break;
            case "next": result = episodeCue(args[0], args[1], args[2], args[3]); break;
            case "sdk": result = createExtensionRegistry(new Map()).invoke("", "metadata", {}); break;
            case "segments": {
                const query = skipQuery.parse(args[0]);
                const read = (url: string, timeout?: number) => Promise.resolve().then(() =>
                    JSON.parse(String((globalThis as any).lumaPlatform.get(url, timeout ?? 2800))));
                result = lookupPlaybackSegments(query, read);
                break;
            }
            default: throw new Error("Contrato Luma desconocido");
        }
        if (result && typeof result.then === "function") {
            result.then(value => (globalThis as any).lumaPlatform.complete(JSON.stringify(value ?? null)),
                error => (globalThis as any).lumaPlatform.fail(String(error)));
            return null;
        }
        return JSON.stringify(result ?? null);
    },
});

