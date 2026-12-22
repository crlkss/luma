import {useEffect,useRef,useState} from "react";
import {ArrowUpRight,Check,RefreshCw,WifiOff,X} from "lucide-react";
import {checkConnection,connectionOrigin} from "./media-gateway-client";

export default function ConnectionHelp(){
  const dialog=useRef<HTMLDialogElement>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [connected,setConnected]=useState(false);
  const [origin,setOrigin]=useState("");
  useEffect(()=>{
    const show=(event:Event)=>{
      const reason=(event as CustomEvent<string>).detail;
      setMessage(reason);setConnected(false);
      void connectionOrigin(AbortSignal.timeout(4000)).then(value=>setOrigin(value??"")).catch(()=>{});
      if(!dialog.current?.open)dialog.current?.showModal();
    };
    window.addEventListener("luma:connection-error",show);
    return ()=>window.removeEventListener("luma:connection-error",show);
  },[]);
  async function verify(){
    setBusy(true);setConnected(false);
    try{
      const signal=AbortSignal.timeout(10000);
      const address=await checkConnection(signal);
      setOrigin(address);setConnected(true);setMessage("El proxy responde. Ya puedes volver a abrir el título.");
    }catch(error){setMessage(error instanceof Error?error.message:"No se pudo comprobar la conexión.");}
    finally{setBusy(false);}
  }
  return <dialog ref={dialog} className="luma-connection-dialog" aria-labelledby="luma-connection-title">
    <div className="luma-connection-top"><span className="luma-connection-symbol">{connected?<Check/>:<WifiOff/>}</span><button type="button" aria-label="Cerrar" onClick={()=>dialog.current?.close()}><X size={20}/></button></div>
    <h2 id="luma-connection-title">{connected?"Conexión lista":"Conexión de reproducción"}</h2>
    <p role="status">{message}</p>
    {!connected&&<>
      <button className="luma-connection-primary" disabled={busy} onClick={()=>void verify()}><RefreshCw size={17} className={busy?"luma-connection-spinning":undefined}/>{busy?"Comprobando…":"Comprobar conexión"}</button>
      <p className="luma-connection-note">Luma conecta automáticamente con su servidor. Puedes usar Wi-Fi o datos móviles. Si el servidor no responde, inténtalo más tarde.</p>
    </>}
    {origin&&<a href={origin+"/health"} target="_blank" rel="noreferrer">Comprobar servidor en Safari <ArrowUpRight size={14}/></a>}
    {connected&&<button className="luma-connection-primary" onClick={()=>dialog.current?.close()}>Volver al catálogo</button>}
  </dialog>;
}
