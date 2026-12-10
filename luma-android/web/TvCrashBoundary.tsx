import {Component, type ReactNode} from "react";
import {native} from "./native";

let lastError="";
export function reportTvError(cause:unknown){
    const name=cause instanceof Error || cause instanceof DOMException?cause.name:"Error";
    const frame=cause instanceof Error
        ? cause.stack?.match(/https:\/\/localhost\/assets\/([\w-]+\.js:\d+:\d+)/)?.[1] : undefined;
    const key=name+" "+(frame??"");
    if(name==="AbortError"||key===lastError)return;
    lastError=key;
    void native.tvDiagnostic({action:"error",value:name,frame}).catch(()=>{});
}

export function startTvDiagnostics(){
    window.addEventListener("error",event=>reportTvError(event.error));
    window.addEventListener("unhandledrejection",event=>reportTvError(event.reason));
    window.addEventListener("luma:tv-diagnostic",event=>{
        const detail=(event as CustomEvent<string>).detail;
        const action=detail==="show"?"show":"stage";
        void native.tvDiagnostic({action,value:detail}).catch(()=>{});
    });
    void native.tvDiagnostic({action:"stage",value:"web-ready"}).catch(()=>{});
}

export default class TvCrashBoundary extends Component<{children:ReactNode},{failed:boolean}>{
    state={failed:false};

    static getDerivedStateFromError(){return {failed:true};}
    componentDidCatch(error:Error){reportTvError(error);}

    render(){
        if(!this.state.failed)return this.props.children;
        return <main className="tv-recovery">
            <h1>No se pudo abrir esta pantalla</h1>
            <button type="button" data-tv-initial onClick={()=>location.reload()}>Volver a abrir Luma</button>
            <button type="button" onClick={()=>void native.tvDiagnostic({action:"show"}).catch(()=>{})}>Ver diagnóstico</button>
        </main>;
    }
}
