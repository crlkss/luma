import type {ProviderConfig} from "./types";

export const primerLatinoId="943f5671-9627-433f-87db-1f11b8bb4207";
export const isPrimerLatino=(id:string|undefined,name:string)=>id===primerLatinoId||/^primer\s*latino\b/i.test(name);

export function primerMediaUrl(input:unknown) {
 if(typeof input!=="string"||input.length>4500||!/^http:\/\//i.test(input))return;
 try {
  const url=new URL(input);
  if(url.protocol!=="http:"||url.username||url.password)return;
  url.protocol="https:";
  return url;
 } catch {}
}

export const webStreamrMbgDefault = {
 id:"943f5671-9627-433f-87db-1f11b8bb4190",
 stable:"https://87d6a6ef6b58-webstreamrmbg.baby-beamup.club",
 fallback:"https://87d6a6ef6b58-webstreamrmbg-dev.baby-beamup.club",
 path:"/"+encodeURIComponent(JSON.stringify({multi:"on",en:"on",es:"on",mx:"on"}))+"/manifest.json",
};

export const nuveRecommendations=[
 {name:"Nuve+",label:"Nuve Plus",description:"Películas y series desde tu cuenta de Nuve.",priority:9},
 {name:"Nuve Debrid",label:"Nuve Debrid",description:"Conecta tu servicio de Debrid y consulta tus fuentes.",priority:8},
 {name:"Nuve Deluxe · TV",label:"Nuve Deluxe",description:"Incluye las fuentes y canales disponibles en tu plan.",priority:8},
] as const;

export const stremioPresets: ProviderConfig[] = [
 {id:"943f5671-9627-433f-87db-1f11b8bb4213",name:"Luma Originals",kind:"stremio",url:"",priority:9,enabled:false,builtin:true,setupNote:"Conecta el enlace privado de tu biblioteca Luma Originals."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4197",name:"Nuve+",kind:"stremio",url:"",priority:9,enabled:false,builtin:true,configureUrl:"https://nuvehub.app/",setupNote:"En NuveHub, inicia sesión y copia tu enlace personal de Stremio."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4212",name:"Nuve Debrid",kind:"stremio",url:"",priority:8,enabled:false,builtin:true,configureUrl:"https://nuvehub.app/",setupNote:"En NuveHub, abre Nuve Debrid y copia tu enlace personal del manifiesto. Pégalo aquí para consultar sus fuentes desde tu cuenta."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4210",name:"Nuve Deluxe · TV",kind:"stremio",url:"",priority:8,enabled:false,builtin:true,configureUrl:"https://nuvehub.app/",setupNote:"Abre NuveHub y copia el manifiesto personal de Nuve Deluxe o Nuve AIO con acceso a TV. Si tu complemento conectado ya publica sus canales, aparecen en TV."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4211",name:"Nuve AIO",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://nuvehub.app/",setupNote:"En NuveHub, copia el manifiesto personal de Nuve AIO. El catálogo y los canales disponibles dependen de los servicios habilitados en tu cuenta."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4198",name:"Addon LATAM",kind:"stremio",url:"",priority:6,enabled:false,builtin:true,configureUrl:"https://addonlatampagina.duckdns.org/",setupNote:"Inicia sesión con Google y copia el enlace de tu complemento."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4199",name:"DeepFlix",kind:"stremio",url:"https://mg.homelabx.qzz.io/manifest.json",priority:5,enabled:false,builtin:true,setupNote:"Complemento Stremio opcional para películas y series."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4194",name:"YukiStreams · HTTP",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://stremio.yukistreams.xyz/configure",setupNote:"Elige reproducción directa en YukiStreams y pega tu manifest.json."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4195",name:"PenguPlay · HTTP",kind:"stremio",url:"",priority:6,enabled:false,builtin:true,configureUrl:"https://pengu.uk/configure",setupNote:"Inicia sesión en PenguPlay y pega tu manifest.json configurado."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4196",name:"LAT-ADD",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,setupNote:"Requiere un manifest.json autorizado de LAT-ADD."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4192",name:"LiteAIO",kind:"stremio",url:"",priority:6,enabled:false,builtin:true,configureUrl:"https://liteaio.com/configure",setupNote:"Pega el enlace manifest.json generado al configurar LiteAIO."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4204",name:"Umbra",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,setupNote:"Pega el enlace Stremio del complemento (manifest.json) que te entregue Umbra."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4205",name:"AIOStreams",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://docs.aiostreams.viren070.me/getting-started/public-instances",setupNote:"Configura tu instancia y copia su enlace Stremio en Save & Install."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4209",name:"TorBox · AIOStreams",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://docs.aiostreams.viren070.me/getting-started/public-instances",setupNote:"En tu instancia de confianza de AIOStreams, habilita TorBox y copia el enlace personal de Stremio desde Save & Install. La clave de TorBox va en AIOStreams."},
 {id:primerLatinoId,name:"Primer Latino",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://www.primerlatino.com/",setupNote:"Desde tu cuenta de Primer Latino, copia el enlace personal de Stremio y pégalo aquí."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4206",name:"CineHack · TorBox",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://addontb.cinehack.net/configure",setupNote:"Para Luma, configura TorBox Essential o superior y pega tu manifest.json personal. El modo directo gratuito usa Nuvio y JC Player."},
 {id:webStreamrMbgDefault.id,name:"WebStreamrMBG · HTTP",kind:"stremio",url:webStreamrMbgDefault.stable+webStreamrMbgDefault.path,priority:5,enabled:true,builtin:true,configureUrl:webStreamrMbgDefault.stable+"/configure"},
 {id:"943f5671-9627-433f-87db-1f11b8bb4193",name:"HDHub · HTTP",kind:"stremio",url:"https://hdhub.thevolecitor.qzz.io/manifest.json",priority:5,enabled:true,builtin:true},
 {id:"943f5671-9627-433f-87db-1f11b8bb4191",name:"AnimES · HTTP",kind:"stremio",url:'https://pigamer37.alwaysdata.net/manifest.json',priority:5,enabled:true,builtin:true,configureUrl:'https://pigamer37.alwaysdata.net/configure'},
 {id:"943f5671-9627-433f-87db-1f11b8bb4201",name:"LTAN · Anime",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,configureUrl:"https://stremio-addons.net/addons/ltan-anime",setupNote:"Pega un enlace personal vigente del complemento."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4202",name:"AnimeLatam",kind:"stremio",url:"https://anine-latam.vercel.app/manifest.json",priority:5,enabled:false,builtin:true,configureUrl:"https://anine-latam.vercel.app/configure",setupNote:"Complemento opcional. Actívalo cuando el manifiesto vuelva a responder."},
 {id:"943f5671-9627-433f-87db-1f11b8bb4183",name:"MediaFusion",kind:"stremio",url:"https://mediafusion.elfhosted.com/manifest.json",priority:5,enabled:true,builtin:true,configureUrl:"https://mediafusion.elfhosted.com/configure"},
 {id:"943f5671-9627-433f-87db-1f11b8bb4184",name:"KnightCrawler",kind:"stremio",url:"",priority:5,enabled:false,builtin:true,setupNote:"Instancia pública retirada. Configura el manifest de una instancia propia.",configureUrl:"https://docs.elfhosted.com/app/knightcrawler/"},
 {id:"943f5671-9627-433f-87db-1f11b8bb4181",name:"Torrentio",kind:"stremio",url:"https://torrentio.strem.fun/manifest.json",priority:5,enabled:true,builtin:true},
 {id:"943f5671-9627-433f-87db-1f11b8bb4182",name:"The Pirate Bay+",kind:"stremio",url:"https://thepiratebay-plus.strem.fun/manifest.json",priority:5,enabled:false,builtin:true}
];
