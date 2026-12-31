import type {Media} from "@/lib/types";
import {api} from "./client";
import {browserAction,browserList,browserOfflineSupported,browserPlayback,browserStart} from "./browser-offline";
export type DownloadEntry={id:string;profile:string;key:string;media:Media;name:string;provider:string;state:"starting"|"downloading"|"paused"|"ready"|"error"|"cancelled";received:number;total:number;createdAt:number;error?:string};
export type DownloadRequest={profile:string;key:string;media:Media;name:string;provider:string;url:string;headers:Record<string,string>};
type Command="pause"|"resume"|"cancel"|"remove";
type Native={downloadMedia:(request:DownloadRequest)=>Promise<DownloadEntry>;downloadList:(profile:string)=>Promise<DownloadEntry[]>;downloadAction:(request:{profile:string;id:string;command:Command})=>Promise<DownloadEntry[]>};
function bridge(){return (window as Window&{multiversoDesktop?:Native}).multiversoDesktop;}
function android(){return document.documentElement.classList.contains("luma-android");}
export function supportsOfflineDownloads(){return typeof window!=="undefined"&&(!!bridge()?.downloadList||android()||browserOfflineSupported());}
export async function startOfflineDownload(request:DownloadRequest){const desktop=bridge();if(desktop?.downloadMedia)return desktop.downloadMedia(request);if(android())return api("download-media",request);return browserStart(request);}
export async function listOfflineDownloads(profile:string):Promise<DownloadEntry[]>{const desktop=bridge();if(desktop?.downloadList)return desktop.downloadList(profile);if(android())return (await api("download-list",{profile})).items;return browserList(profile);}
export async function offlineAction(profile:string,id:string,command:Command){const desktop=bridge();if(desktop?.downloadAction)return desktop.downloadAction({profile,id,command});if(android())return (await api("download-action",{profile,id,command})).items;return browserAction(profile,id,command);}

export async function offlinePlaybackUrl(id:string){return bridge()?.downloadList||android()?"luma-offline:"+id:browserPlayback(id);}
