import {createRoot} from "react-dom/client";
import Studio from "@/components/Studio";
import "virtual:luma-mobile-styles";
import "./web.css";
import {installBrowserApi} from "./browser-api";
import ConnectionHelp from "./ConnectionHelp";
import {activateGatewayInvite} from "./media-gateway-client";

document.documentElement.classList.add("luma-web");
installBrowserApi();
activateGatewayInvite();
createRoot(document.getElementById("root")!).render(<><Studio web /><ConnectionHelp/></>);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(import.meta.env.BASE_URL + "sw.js").catch(console.warn);
  }, {once:true});
}
