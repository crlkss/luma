import {createRoot} from "react-dom/client";
import Studio from "@/components/Studio";
import "virtual:luma-mobile-styles";
import "./web.css";
import {installBrowserApi} from "./browser-api";
import {receiveExternalReturn} from "./external-session";

document.documentElement.classList.add("luma-web");
installBrowserApi();
void receiveExternalReturn();
window.addEventListener("hashchange",()=>void receiveExternalReturn());
window.addEventListener("pageshow",()=>void receiveExternalReturn());
createRoot(document.getElementById("root")!).render(<Studio web />);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(import.meta.env.BASE_URL + "sw.js").catch(console.warn);
  }, {once:true});
}
