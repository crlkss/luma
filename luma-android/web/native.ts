import { registerPlugin } from "@capacitor/core";
import type { Progress } from "@/lib/types";
export const native = registerPlugin<{
    interfaceMode():Promise<{television:boolean}>;
    checkForUpdates():Promise<void>;
    tvDiagnostic(input:{action:"stage"|"error"|"show";value?:string;frame?:string}):Promise<void>;
    tapFeedback():Promise<void>;
    remoteFeedback(input:{confirm:boolean}):Promise<void>;
    readClipboard():Promise<{text:string}>;
    writeClipboard(input:{text:string}):Promise<void>;
    request(input:{path:string;method:string;body?:string}):Promise<{body:string;type:string;status:number}>;
    play(input:object):Promise<{nextSeason?:number;nextEpisode?:number;progress?:Progress}>;
}>("LumaAndroid");
