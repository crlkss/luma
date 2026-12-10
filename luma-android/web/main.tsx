import "./fire-webview";
import { createRoot } from "react-dom/client";
import { native } from "./native";
import Studio from "@/components/Studio";
import LumaRoomChat from "@/components/LumaRoomChat";
import PrismaSounds from "@/components/PrismaSounds";
import type {RoomChatRequest} from "@/lib/luma/chat";
import "virtual:desktop-css";
import "./android.css";
import "./tv.css";
import {setupTvNavigation} from "./tv-navigation";
import TvCrashBoundary, {startTvDiagnostics} from "./TvCrashBoundary";

Object.assign(window,{lumaAndroidBack() {
    const dialog=[...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].at(-1);
    const television=document.documentElement.classList.contains("luma-tv");
    const back=(dialog??document).querySelector<HTMLButtonElement>(television
        ? ".profile-unlock-back, [data-tv-back]:not(:disabled)"
        : ".profile-unlock-back");
    if(back){back.click();return;}
    if(dialog){ dialog.dispatchEvent(new Event("cancel",{cancelable:true})); return; }
    const event=new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true});
    if(!window.dispatchEvent(event))return;
    const home=document.querySelector<HTMLButtonElement>(".prisma-nav-links button");
    if(television&&(!home||home.getAttribute("aria-current")==="page"))return "exit";
    home?.click();
}});
document.documentElement.classList.add("luma-android");
window.addEventListener("luma:check-android-update",()=>{void native.checkForUpdates().catch(()=>{});});
const pressedControls=new Map<number,HTMLElement>();
document.addEventListener("pointerdown",event=>{
    if(event.pointerType==="mouse"||event.button!==0)return;
    const control=(event.target instanceof Element?event.target:null)?.closest<HTMLElement>(
        "button:not(:disabled), a[href], [role='button'], [role='tab']"
    );
    if(!control||control.getAttribute("aria-disabled")==="true")return;
    pressedControls.set(event.pointerId,control);
    control.dataset.touchPressed="";
    void native.tapFeedback().catch(()=>{});
},{passive:true,capture:true});
function releaseControl(event:PointerEvent){
    const control=pressedControls.get(event.pointerId);
    if(!control)return;
    pressedControls.delete(event.pointerId);
    delete control.dataset.touchPressed;
}
document.addEventListener("pointerup",releaseControl,{passive:true,capture:true});
document.addEventListener("pointercancel",releaseControl,{passive:true,capture:true});
window.addEventListener("blur",()=>{
    for(const control of pressedControls.values())delete control.dataset.touchPressed;
    pressedControls.clear();
});
const browserFetch = window.fetch.bind(window);
window.fetch = async (input,init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return browserFetch(input,init);
    const request = new Request(input,init);
    if(request.signal.aborted)throw request.signal.reason;
    let abort!: () => void;
    const cancelled = new Promise<never>((_,reject)=>{
        abort=()=>reject(request.signal.reason);
        request.signal.addEventListener("abort",abort,{once:true});
    });
    try {
        const method=request.method;
        const body=method==="GET"||method==="HEAD"?undefined:await request.text();
        if(request.signal.aborted)throw request.signal.reason;
        const response=await Promise.race([native.request({path:url.pathname+url.search,method,body}),cancelled]);
        return new Response(response.body || null,{status:response.status,headers:{"Content-Type":response.type}});
    } finally {
        request.signal.removeEventListener("abort",abort);
    }
};

const root=createRoot(document.getElementById("root")!);
const chat=(window as Window&{LumaRoom?:{postMessage(value:string):void;onmessage?:(event:MessageEvent)=>void}}).LumaRoom;
if(location.hostname==="appassets.androidplatform.net"&&location.pathname==="/luma-room.html"&&chat){
    if(new URLSearchParams(location.search).has("tv"))setupTvNavigation();
    const pending=new Map<number,{resolve:(data:any)=>void;reject:(error:Error)=>void}>();
    let sequence=0;
    const transport:RoomChatRequest=(action,values)=>new Promise((resolve,reject)=>{
        const id=++sequence;
        pending.set(id,{resolve,reject});
        chat.postMessage(JSON.stringify({id,action,...values}));
        setTimeout(()=>{if(pending.delete(id))reject(new Error("El chat no respondió."));},12000);
    });
    chat.onmessage=event=>{
        const data=JSON.parse(event.data);
        if(data.room){
            localStorage.setItem("prisma:sound-effects",data.sounds===false?"off":"on");
            root.render(<main className="luma-android-room"><PrismaSounds/><LumaRoomChat room={data.room} profile={data.profile} transport={transport} initiallyOpen/></main>);
            return;
        }
        const operation=pending.get(data.id);
        if(!operation)return;
        pending.delete(data.id);
        if(data.error)operation.reject(new Error(data.error));else operation.resolve(data.result);
    };
    chat.postMessage(JSON.stringify({action:"ready"}));
}else {
    void native.interfaceMode().catch(()=>({television:false})).then(({television})=>{
        if(television){
            startTvDiagnostics();
            setupTvNavigation();
        }
        root.render(television?<TvCrashBoundary><Studio/></TvCrashBoundary>:<Studio/>);
    });
}

