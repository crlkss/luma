"use client";
import WatchList from "./WatchList";
import PrismaNavigation, {LiquidSwitch} from "./PrismaNavigation";
import {catalogProgram} from "@/lib/luma/catalog-programs";
import type {LiveChannel} from "@/lib/luma/live-tv";
import {castPlayback,type CastPlayback} from "@/lib/luma/cast";
import CastPanel from "./CastPanel";
import {Cast} from "lucide-react";
import type {CommunityMedia} from "@/lib/luma/community";
import ProfilePicker, {ProfileAvatar} from "./ProfilePicker";
import {familyRequest} from "@/lib/luma/family-client";
import WatchPartyPanel,{getParties,type Party} from "./WatchParty";
import {partyTitle} from "@/lib/luma/together";
import LumaGroups,{groupUnread,Unread,useGroupInbox} from "./LumaGroups";
import {chatSound} from "@/lib/luma/chat";
import type {SharedEpisode} from "@/lib/luma/social-client";
import SetupGuide from "./SetupGuide";
import LumaReleaseSetting, {LumaReleaseNotice, LumaUpdatePrompt, useLumaUpdate, useReleaseNotice} from "./LumaReleaseSetting";
import NuvioRepositories from "./NuvioRepositories";
import AddonInstall from "./AddonInstall";
import LumaLibrarySetting from "./LumaLibrarySetting";
import RecommendationShelves from "./RecommendationShelves";
import GlobalSearch from "./GlobalSearch";
import {navigateWithMotion,revealDetail,touchWeb} from "./CatalogMotion";
import {ContinuePreview,DetailPreview} from "./PrismaPreview";
import {homeDiscoveryCategories,platformCollections,searchGenreCategories} from "@/lib/home-discovery";
import { lazy, startTransition, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {flushSync} from "react-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Search,
  Plus,
  X,
  Play,
  Check,
  ChevronDown, ChevronRight, Info,
  Layers3, Minus, Maximize2,
  UserRound,
  FolderOpen,
  Link2,
  RefreshCw,
  MonitorPlay,
  History,
  Clapperboard,
  CheckCircle2,
  Trash2,
  Settings2, UsersRound, Bell, Send, MessagesSquare,
  Sparkles, Moon, Zap, Laugh, Heart, Orbit, Drama,
} from "lucide-react";
import {
  Media,
  Platform,
  Profile,
  ProviderConfig,
  Progress,
  Source,
  platforms,
  mediaKey,
  Episode, WatchNote, metadataPath, episodeImage,
} from "@/lib/types";
import { demo, playbackExample } from "@/lib/demo";
import AddonBrowser from "./AddonBrowser";
import CoverTitle from "./experiences/CoverTitle";
import { Artwork, Shelf } from "./Primitives";

import {PlaybackPending} from "./PlaybackLoading";
import {LumaDiscordSetting,useLumaDiscord} from "./LumaDiscord";
import PrismaSounds from "./PrismaSounds";
import {identity as httpIdentity} from "@/lib/http-source.cjs";
import {isFinished,latestByTitle} from "@/lib/watch-progress";
import {findNextEpisode} from "./next-episode";
import {episodeHasAired,watchEpisodeUpdates} from "./episode-refresh";
import {compareSources} from "@/lib/source-ranking";
import {readTrackSettings,resolveTrackSettings} from "./TrackSettings";
import {readSeriesTracks} from "./series-tracks";
import TrackSettingsForm from "./TrackSettings";
import MenuSelect from "./MenuSelect";
import {loadVideoJS} from "@/lib/videojs-loader";
import { clockTime } from "./experiences/InfiniteRows";
import {CatalogContinuation, CategoryCatalog, type DiscoveryShelf, DiscoveryShelves, catalogTypeLabels, PosterGrid, PosterShelf, PosterSkeleton, PrismaSpotlight, ProviderLogo, ProvidersRow} from "./PrismaCatalog";

import type {HomeDiscoveryCategory} from "@/lib/home-discovery";

const Community=lazy(()=>import("./Community"));
const LiveTV=lazy(()=>import("./LiveTV"));
const Player=lazy(()=>import("./Playback"));
const Lumine=lazy(()=>import("./Lumine"));
const MexicanDiscovery=lazy(()=>import("./MexicanDiscovery"));
const tvHighlights=homeDiscoveryCategories.slice(0,6);

type CatalogType = Media["type"];
type Theme = "prisma" | Platform;
type HomeTab = "home" | "history" | "list" | "community" | "live" | "profile" | CatalogType;
const searchPicks=[
  {id:"anime",facet:"Anime",type:"tv",title:"Anime",description:"Mundos animados",icon:Sparkles,tone:"violet"},
  {id:"kdrama",facet:"K-dramas",type:"tv",title:"K-dramas",description:"Historias de Corea",icon:Heart,tone:"rose"},
  {id:"action",facet:"Acción",type:"movie",title:"Acción",description:"Películas de ritmo rápido",icon:Zap,tone:"amber"},
  {id:"comedy",facet:"Comedia",type:"movie",title:"Comedia",description:"Películas para reír",icon:Laugh,tone:"teal"},
  {id:"scifi",facet:"Ciencia ficción",type:"tv",title:"Ciencia ficción",description:"Series de otros mundos",icon:Orbit,tone:"blue"},
  {id:"thriller",facet:"Suspenso",type:"movie",title:"Suspenso",description:"Películas con tensión",icon:Moon,tone:"slate"},
  {id:"drama",facet:"Drama",type:"tv",title:"Drama",description:"Series para engancharte",icon:Drama,tone:"plum"},
] as const;
type DiscoveryPage = {items: Media[]; page: number; totalPages: number; demo: boolean};
const themeKey = "prisma:theme";
const emptyDiscovery = (type: CatalogType): DiscoveryPage => ({
  items: demo.filter(media=>media.type===type), page:0, totalPages:1, demo:true,
});
function mergeCatalog(items:Media[]){
  const unique=new Map<string,Media>();
  for(const item of items){
    const key=mediaKey(item);
    if(!unique.has(key))unique.set(key,item);
  }
  return [...unique.values()];
}
const experiences = {
  netflix: lazy(()=>import("./experiences/Netflix")),
  disney: lazy(()=>import("./experiences/Disney")),
  prime: lazy(()=>import("./experiences/Prime")),
  hbo: lazy(()=>import("./experiences/Hbo")),
  paramount: lazy(()=>import("./experiences/Paramount")),
};
async function api(path: string, body?: unknown, method?: string) {
  const r = await fetch(`/api/${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "No se pudo completar la operación");
  return d;
}
async function resolveFast(body:unknown,onSources:(sources:Source[])=>void,signal?:AbortSignal){
 const operationId=crypto.randomUUID();
 const response=await fetch("/api/resolve",{signal,method:"POST",headers:{"Content-Type":"application/json",Accept:"application/x-ndjson","X-Prisma-Operation":operationId},body:JSON.stringify(body)});
 if(!response.ok)throw new Error("No se pudieron consultar las fuentes");
 const reader=response.body?.getReader();if(!reader)throw new Error("No se recibió respuesta");
 const decoder=new TextDecoder();let buffer="",result:any={sources:[],errors:[]};
 while(true){const {done,value}=await reader.read();buffer+=decoder.decode(value,{stream:!done});const lines=buffer.split("\n");buffer=lines.pop()||"";for(const line of lines){if(!line.trim())continue;const update=JSON.parse(line);if(update.error)throw new Error(update.error);if(update.sources)update.sources=update.sources.map((source:Source)=>({...source,operationId}));result=update;if(update.sources?.length)onSources(update.sources);}if(done)break;}
 return result;
}
function currentSources(sources:Source[]){
 const minimum=Date.now()+5000;
 return sources.filter(source=>!source.http?.expiresAt||source.http.expiresAt>minimum);
}
function Modal({
  title,
  close,
  children,
  wide = false,
  busy = false,
  theme,
  className,
  openingRect,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  wide?: boolean;
  busy?: boolean;
  theme?: string;
  className?: string;
  openingRect?: DOMRect;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing=useRef<ReturnType<typeof setTimeout>|null>(null);
  function dismiss(){
    if(busy)return;
    if(touchWeb()||matchMedia("(prefers-reduced-motion: reduce)").matches){close();return;}
    if(closing.current)return;
    ref.current?.classList.add("menu-leaving");
    closing.current=setTimeout(close,150);
  }
  useEffect(() => {
    const el = ref.current;
    if(!el)return;
    const previousFocus=document.activeElement;
    el.showModal();
    const initial=el.querySelector<HTMLButtonElement>("button[data-tv-initial]:enabled");
    if(initial){initial.focus({preventScroll:true});el.scrollTop=0;}
    const art=el.querySelector<HTMLElement>(".detail-art");
    if(art&&openingRect)revealDetail(art,openingRect);
    return () => {
      if(closing.current)clearTimeout(closing.current);
      el.close();
      if(!document.querySelector("dialog[open]")&&previousFocus instanceof HTMLElement&&previousFocus.isConnected){
        previousFocus.focus({preventScroll:true});
      }
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide" : ""} ${theme ? `detail-shell detail-shell-${theme}` : ""} ${className||""}`}
      aria-label={title}
      onCancel={e=>{e.preventDefault();dismiss();}}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="Cerrar" onClick={dismiss}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
type WindowAction = "close" | "minimize" | "maximize";

function WindowControls({standalone=false}:{standalone?:boolean}) {
  const [action,setAction]=useState<((value:WindowAction)=>Promise<void>)>();
  useEffect(()=>{
    const desktop=window as Window & {multiversoDesktop?:{windowAction?:(value:WindowAction)=>Promise<void>}};
    setAction(()=>desktop.multiversoDesktop?.windowAction);
  },[]);
  if(!action)return null;
  const controls=[
    {value:"close",label:"Cerrar ventana",Icon:X},
    {value:"minimize",label:"Minimizar ventana",Icon:Minus},
    {value:"maximize",label:"Maximizar o restaurar ventana",Icon:Maximize2},
  ] as const;
  return <div className={"prisma-window-controls"+(standalone?" prisma-window-controls-standalone":"")}
    role="group" aria-label="Controles de ventana">
    {controls.map(({value,label,Icon})=><button type="button" key={value} data-action={value}
      aria-label={label} title={label} onClick={()=>void action(value).catch(()=>{})}>
      <span><Icon size={9} strokeWidth={2.4} aria-hidden="true"/></span>
    </button>)}
  </div>;
}

export default function Studio({web=false}:{web?:boolean}={}) {
  const [settingsTab,setSettingsTab]=useState<"general"|"languages"|"sources"|"library">("general");
  const [sourceFilter,setSourceFilter]=useState("");
  const [prioritySaving,setPrioritySaving]=useState<Set<string>>(()=>new Set());
  const pendingPriorities=useRef(new Set<string>());
  const settingsBody=useRef<HTMLDivElement>(null);
  const setupPending=useRef(false);
  const [setupGuide,setSetupGuide]=useState(false);
  const [platform, setPlatform] = useState<Platform | null>(null),
    [filter, setFilter] = useState("Inicio"),
    [hero, setHero] = useState(0),
    [items, setItems] = useState<Media[]>(demo),
    [search, setSearch] = useState(""),
    [panel, setPanel] = useState<
      "settings" | "profiles" | "library" | "references" | "party" | "groups" | "inbox" | null
    >(null),
    [selected, setSelected] = useState<Media | null>(null),
    [details, setDetails] = useState<Media | null>(null),
    [season, setSeason] = useState(1),
    [episodes, setEpisodes] = useState<Episode[]>([]),
    [episodeWindowStart,setEpisodeWindowStart]=useState(0),
    [episodesLoading, setEpisodesLoading] = useState(false),
    [episodeError,setEpisodeError]=useState(""),
    [sourceList, setSourceList] = useState<Source[]>([]),
    [sourceErrors, setSourceErrors] = useState<string[]>([]),
    [playKey, setPlayKey] = useState(""),
    [playing, setPlaying] = useState<{
      media: Media;
      sources: Source[];
      key: string;
      preferredSourceId?: string;
      sourcesPending?: boolean;
      restart?: boolean;
      startAt?: number;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [openingPlayback,setOpeningPlayback]=useState<string|null>(null),
    [toast, setToast] = useState(""),
    [profiles, setProfiles] = useState<Profile[]>([
      { id: "default", name: "Mi perfil", color: "#607de5" },
    ]),
    [profile, setProfile] = useState("default"),
    [profileChosen,setProfileChosen]=useState(false),
    [profilesLoaded,setProfilesLoaded]=useState(false),
    [providers, setProviders] = useState<ProviderConfig[]>([]),
    [library, setLibrary] = useState<Media[]>([]),
    [watchlist, setWatchlist] = useState<Media[]>([]),
    [progress, setProgress] = useState<(Progress & { key: string })[]>([]),
    [status, setStatus] = useState<any>(null),
    [isDemo, setIsDemo] = useState(true),
    [page, setPage] = useState(1),
    [hasMore, setHasMore] = useState(false);
  const [watchnotes,setWatchnotes]=useState<{profile:string;entries:WatchNote[]}>();
  const [connectorEditor,setConnectorEditor]=useState<ProviderConfig|null>(null);
  const [connectorSaving,setConnectorSaving]=useState(false);
  const [connectorError,setConnectorError]=useState("");
  const [platformLeaving,setPlatformLeaving]=useState(false);
  const [theme,setTheme]=useState<Theme>("prisma");
  const [soundEffects,setSoundEffects]=useState(true);
  const [providerType,setProviderType]=useState<CatalogType|null>(null);
  const [discovery,setDiscovery]=useState<Record<CatalogType,DiscoveryPage>>({
    movie:emptyDiscovery("movie"),tv:emptyDiscovery("tv"),
  });
  const [discoveryError,setDiscoveryError]=useState("");
  const [discoveryBusy,setDiscoveryBusy]=useState<Partial<Record<CatalogType,boolean>>>({});
  const [discoveryMoreError,setDiscoveryMoreError]=useState<Partial<Record<CatalogType,string>>>({});
  const [discoveryRetry,setDiscoveryRetry]=useState(0);
  const moreDiscoveryRequest=useRef<Partial<Record<CatalogType,AbortController>>>({});
  const [providerPages,setProviderPages]=useState<{key:string; pages:Record<CatalogType,{page:number; totalPages:number}>}>();
  const [providerRequests,setProviderRequests]=useState<Partial<Record<CatalogType,{loading?:boolean; error?:string}>>>({});
  const providerControllers=useRef<Partial<Record<CatalogType,AbortController>>>({});
  const providerQueryKey=`${platform||""}:${filter}:${search}`;
  const currentProviderQuery=useRef(providerQueryKey);
  currentProviderQuery.current=providerQueryKey;
  const platformChange=useRef<ReturnType<typeof setTimeout>|null>(null);
  const currentPlatform=useRef(platform);
  currentPlatform.current=platform;
  const [familyLinked,setFamilyLinked]=useState(false);
  const television=typeof document!=="undefined"&&document.documentElement.classList.contains("luma-tv");
  const [hydratedProfile,setHydratedProfile]=useState<string>();
  const [socialProfile,setSocialProfile]=useState<string>();
  const profileReady=!television||hydratedProfile===profile;
  const socialReady=!television||socialProfile===profile;
  useEffect(()=>{
    if(!television||!profileChosen||!profileReady)return;
    const timer=window.setTimeout(()=>setSocialProfile(profile),6000);
    return ()=>window.clearTimeout(timer);
  },[television,profileChosen,profileReady,profile]);
  const [openProfileGroup,setOpenProfileGroup]=useState(false);
  const [partySync,setPartySync]=useState<"loading"|"ready"|"error">("loading");
  const partyRevision=useRef(0);
  const pendingPartyWrites=useRef(0);
  const partyProfile=useRef(profile);
  partyProfile.current=profile;
  const [parties,setParties]=useState<Party[]>([]);
  const [watchingParty,setWatchingParty]=useState<string>();
  const [partyDraft,setPartyDraft]=useState<string>();
  const [creatingParty,setCreatingParty]=useState(false);
  const creatingPartyRef=useRef(false);
  const activeParty=parties.find(room=>room.host===watchingParty);
  const ownCloudProfile=profiles.find(item=>item.id===profile&&item.cloud&&item.locked&&!item.needsPin);
  // Profile snapshots replace their objects on refresh. Only a change in
  // authentication should restart the background poll.
  const cloudProfileOpen=!!ownCloudProfile;
  const compactWeb=web&&touchWeb();
  const groupInbox=useGroupInbox(profile,cloudProfileOpen&&profileChosen&&socialReady,compactWeb?9000:5000);
  const roomInvites=useMemo(()=>parties.filter(room=>room.invited),[parties]);
  const messageCount=useMemo(()=>groupInbox?.groups.reduce((count,group)=>count+groupUnread(profile,group),0)??0,[groupInbox,profile]);
  const inviteCount=roomInvites.length+(groupInbox?.groups.filter(group=>!group.accepted).length??0);
  const socialAlerts=useRef<{profile:string;invites:Set<string>;messages:Set<string>}|null>(null);
  useEffect(()=>{
    if(!ownCloudProfile||!profileChosen||!groupInbox||partySync!=="ready")return;
    const invites=new Set([...roomInvites.map(room=>"room:"+room.host+":"+room.createdAt),...groupInbox.groups.filter(group=>!group.accepted).map(group=>group.id)]);
    const messages=new Set(groupInbox.groups.flatMap(group=>group.recent?.map(message=>message.id)??[]));
    const previous=socialAlerts.current;
    socialAlerts.current={profile,invites,messages};
    if(previous?.profile!==profile)return;
    if([...invites].some(id=>!previous.invites.has(id))){
      chatSound("invite");setToast("Tienes una nueva invitación.");
    }else if(!watchingParty&&messageCount&&panel!=="groups"&&[...messages].some(id=>!previous.messages.has(id))){
      chatSound("message");setToast("Nuevo mensaje de grupo.");
    }
  },[profile,ownCloudProfile,profileChosen,groupInbox,parties,partySync,watchingParty,panel,messageCount]);
  const [shareEpisode,setShareEpisode]=useState<SharedEpisode>();
  useEffect(()=>{setShareEpisode(undefined);},[profile]);
  async function partyRequest(action:string,values:object={}){
    const revision=++partyRevision.current;
    pendingPartyWrites.current++;
    try{
      const result=await getParties(profile,action,values);
      if(partyProfile.current===profile&&revision===partyRevision.current){
        setParties(result);setPartySync("ready");
      }
    }finally{pendingPartyWrites.current--;}
  }
  useEffect(()=>{
    setParties([]);setWatchingParty(undefined);setPartyDraft(undefined);setPartySync("loading");
  },[profile]);
  useEffect(()=>{
    if(!familyLinked||!profileChosen||!ownCloudProfile||!socialReady)return;
    let active=true,busy=false,lastRooms:string|undefined;
    const refresh=async()=>{
      if(!active||busy||document.hidden||pendingPartyWrites.current)return;
      busy=true;
      const revision=partyRevision.current;
      const current=()=>active&&partyProfile.current===profile&&revision===partyRevision.current;
      try{
        const result=await getParties(profile,"party-list");
        if(current()){
          // serverTime advances even when the lobby has not changed. The active
          // room still needs that clock for playback synchronization.
          const fingerprint=watchingParty?undefined:JSON.stringify(result.map(({serverTime,...room})=>room));
          if(fingerprint===undefined||fingerprint!==lastRooms){setParties(result);lastRooms=fingerprint;}
          setPartySync("ready");
        }
      }catch{if(current())setPartySync("error");}
      finally{busy=false;}
    };
    void refresh();
    const timer=window.setInterval(refresh,watchingParty?750:panel==="party"?2200:compactWeb?8500:4200);
    const visible=()=>{if(!document.hidden)void refresh();};
    window.addEventListener("focus",visible);
    document.addEventListener("visibilitychange",visible);
    return()=>{
      active=false;clearInterval(timer);
      window.removeEventListener("focus",visible);
      document.removeEventListener("visibilitychange",visible);
    };
  },[familyLinked,profileChosen,!!ownCloudProfile,profile,watchingParty,panel==="party",socialReady,compactWeb]);
  async function playParty(room:Party){
    const [, , s, ep]=room.playKey.split(":");
    setWatchingParty(room.host);
    setSelected(null);setDetails(null);setPanel(null);
    const description=room.media.playbackEpisode;
    const chosen=description&&ep?{...description,id:Number(ep),still_path:null}:undefined;
    await resolve(room.media,s?Number(s):undefined,ep?Number(ep):undefined,true,undefined,chosen);
  }
  async function makeParty(item:Media,episode?:Episode){
    if(creatingPartyRef.current)return;
    creatingPartyRef.current=true;
    setCreatingParty(true);
    try{
      await partyRequest("party-create",partyTitle(item,episode));
      notify("Sala creada. Aparece en Ver juntos para los perfiles de Luma.");
      setPartyDraft(undefined);
      setSelected(null);setDetails(null);setPanel("party");
    }catch(error){notify((error as Error).message);}
    finally{creatingPartyRef.current=false;setCreatingParty(false);}
  }
  const stateVersion=useRef(0);
  const renderedFamilyVersion=useRef<{profile:string;version:number}|undefined>(undefined);
  const detailVersion = useRef(0);
  const detailOpening=useRef<DOMRect>(undefined);
  const resolveVersion = useRef(0);
  const resolveSearch=useRef<AbortController|null>(null);
  useEffect(()=>()=>resolveSearch.current?.abort(),[]);
  const notify = (s: string) => setToast(s);
  async function loadState() {
    const version=++stateVersion.current;
    const rosterOnly=television&&!profileChosen;
    const initialTvLoad=television&&!profileReady&&!rosterOnly;
    if(initialTvLoad)tvDiagnostic("profile-loading");
    try {
      const d = await api(`state?profile=${encodeURIComponent(profile)}${rosterOnly?"&roster=1":""}`);
      if(version!==stateVersion.current)return;
      if(typeof d.familyVersion==="number")renderedFamilyVersion.current={profile:d.profileId??profile,version:d.familyVersion};
      const usableProfiles:Profile[]=Array.isArray(d.profiles)?d.profiles.filter((item:any)=>item&&typeof item.id==="string"&&
        /^[\w-]{1,80}$/.test(item.id)&&typeof item.name==="string"&&item.name.trim().length>0):[];
      setProfiles([...new Map(usableProfiles.map(item=>[item.id,item])).values()]);
      setFamilyLinked(!!d.familyLinked);
      setProfilesLoaded(true);
      if(d.profileId&&d.profileId!==profile){
        setProfile(d.profileId);
        try{localStorage.setItem("multiverso-profile",d.profileId);}catch{}
        if(d.needsPin)setProfileChosen(false);
      }
      let setupSeen=false;
      try{setupSeen=localStorage.getItem("prisma:setup-seen")==="yes";}catch{}
      setupPending.current=!!d.setupPending&&!setupSeen;
      if(rosterOnly)return;
      setProviders(Array.isArray(d.providers)?d.providers:[]);
      const validMedia=(rows:unknown[])=>rows.filter((item):item is Media=>!!item&&typeof item==="object"&&
        Number.isFinite((item as Media).id)&&["movie","tv"].includes((item as Media).type)&&typeof (item as Media).title==="string");
      setLibrary(Array.isArray(d.library)?validMedia(d.library):[]);
      setWatchlist(Array.isArray(d.watchlist)?validMedia(d.watchlist):[]);
      const savedNotes=(Array.isArray(d.watchnotes)?d.watchnotes:[]).filter((item:WatchNote)=>item&&
        typeof item.key==="string"&&item.key.length>0&&typeof item.note==="string"&&
        (item.rating===null||typeof item.rating==="number"&&Number.isFinite(item.rating)&&item.rating>=0&&item.rating<=10));
      setWatchnotes({profile:d.profileId||profile,entries:savedNotes});
      const savedProgress=(Array.isArray(d.progress)?d.progress:[])
        .filter((item:Progress)=>item&&typeof item.key==="string"&&item.key.length>0&&item.media&&
          Number.isFinite(item.media.id)&&["movie","tv"].includes(item.media.type)&&typeof item.media.title==="string"&&
          Number.isFinite(item.seconds)&&item.seconds>=0&&Number.isFinite(item.duration)&&item.duration>=0)
        .sort((a:Progress,b:Progress)=>String(a.updatedAt||"").localeCompare(String(b.updatedAt||"")));
      setProgress([...new Map<string,Progress>(savedProgress.map((p:Progress)=>[p.key,p])).values()]
        .sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||""))));
    } catch (e) {
      if(version===stateVersion.current){
        setProfilesLoaded(true);
        notify((e as Error).message);
      }
    } finally {
      if(television&&!rosterOnly&&version===stateVersion.current){
        setHydratedProfile(profile);
        if(initialTvLoad)tvDiagnostic("profile-ready");
      }
    }
  }
  useEffect(() => {
    void loadState();
  }, [profile,television&&profileChosen]);
  useEffect(()=>{
    if(television&&profilesLoaded&&!profileChosen)tvDiagnostic("profile-picker");
  },[television,profilesLoaded,profileChosen]);
  useEffect(() => {
    if(!familyLinked||!socialReady||((television||web)&&!profileChosen))return;
    let cancelled=false;
    let pending=false;
    const sync=async()=>{
      if(pending||cancelled||document.hidden)return;
      pending=true;
      try{
        const result=await familyRequest("refresh",{profileId:profileChosen?profile:undefined});
        if(cancelled)return;
        const current=result.profiles?.find(item=>item.id===profile);
        if(profileChosen&&(current?.needsPin||(!current&&cloudProfileOpen)))setProfileChosen(false);
        const rendered=renderedFamilyVersion.current;
        if(!web||result.familyVersion===undefined||rendered?.profile!==profile||rendered?.version!==result.familyVersion)
          await loadState();
      }catch{/* Local playback and lists remain available during an outage. */}
      finally{pending=false;}
    };
    void sync();
    const timer=setInterval(sync,television?45000:12000);
    window.addEventListener("focus",sync);
    window.addEventListener("online",sync);
    return ()=>{
      cancelled=true;clearInterval(timer);
      window.removeEventListener("focus",sync);
      window.removeEventListener("online",sync);
    };
  },[familyLinked,profile,profileChosen,socialReady,cloudProfileOpen,web,television]);
  useEffect(() => {
    setProfile(localStorage.getItem("multiverso-profile") || "default");
    setSoundEffects(localStorage.getItem("prisma:sound-effects")!=="off");
    const value = new URLSearchParams(location.search).get("platform");
    const preference=platforms.find(item=>item.id===localStorage.getItem(themeKey))?.id??"prisma";
    setTheme(preference);
    const landing=platforms.find(item=>item.id===value)?.id;
    if(landing)setPlatform(landing);
    else if(preference!=="prisma"){
      setPlatform(preference);
      history.replaceState({}, "", `?platform=${preference}`);
    }
    const pop = () => {
      const v = new URLSearchParams(location.search).get("platform");
      setGlobalSearch(false);
      setProviderType(null);
      setHomeTab("home");
      changePlatform(platforms.some(p=>p.id===v)?v as Platform:null,false);
    };
    addEventListener("popstate", pop);
    return () => {
      removeEventListener("popstate",pop);
      if(platformChange.current)clearTimeout(platformChange.current);
    };
  }, []);
  useEffect(()=>{
    if(!profileChosen)return;
    let active=true;
    api("status").then(value=>{if(active)setStatus(value);}).catch(()=>{});
    return ()=>{active=false;};
  },[profileChosen]);
  const discoverHome=profileChosen&&profileReady&&!platform;
  const discoveryReady=discovery.tv.page>0&&discovery.movie.page>0;
  useEffect(()=>{
    if(!discoverHome||discoveryReady)return;
    if(television)tvDiagnostic("catalog-loading");
    const abort=new AbortController();
    setDiscoveryError("");
    void Promise.all((["movie","tv"] as const).map(async type=>{
      const response=await fetch(`/api/discovery?type=${type}`,{signal:abort.signal});
      if(!response.ok)throw new Error("No se pudo actualizar el catálogo.");
      return await response.json() as Omit<DiscoveryPage,"page">;
    })).then(([movie,tv])=>{
      if(!abort.signal.aborted){
        startTransition(()=>setDiscovery({movie:{...movie,page:1},tv:{...tv,page:1}}));
        if(television)tvDiagnostic("catalog-ready");
      }
    }).catch(error=>{if(!abort.signal.aborted)setDiscoveryError(error.message);});
    return()=>abort.abort();
  },[discoverHome,discoveryReady,discoveryRetry]);
  useEffect(()=>()=>Object.values(moreDiscoveryRequest.current).forEach(request=>request?.abort()),[]);

  async function moreDiscovery(type: CatalogType){
    if(moreDiscoveryRequest.current[type])return;
    const current=discovery[type];
    if(!current.page||current.page>=current.totalPages)return;
    const request=new AbortController();
    moreDiscoveryRequest.current[type]=request;
    setDiscoveryBusy(before=>({...before,[type]:true}));
    setDiscoveryMoreError(before=>({...before,[type]:undefined}));
    const page=current.page+1;
    try {
      const response=await fetch(`/api/discovery?type=${type}&page=${page}`,{signal:request.signal});
      if(!response.ok)throw new Error("No se pudieron cargar más títulos.");
      const result: Omit<DiscoveryPage,"page">=await response.json();
      if(!request.signal.aborted)setDiscovery(previous=>({...previous,
        [type]:{...result,page,items:mergeCatalog([...previous[type].items,...result.items])},
      }));
    }catch(error){
      if(!request.signal.aborted)setDiscoveryMoreError(before=>({...before,[type]:(error as Error).message}));
    }finally{
      if(moreDiscoveryRequest.current[type]===request){
        delete moreDiscoveryRequest.current[type];
        if(!request.signal.aborted)setDiscoveryBusy(before=>({...before,[type]:false}));
      }
    }
  }
  async function moreProvider(type:CatalogType){
    const current=providerPages?.key===providerQueryKey?providerPages.pages[type]:undefined;
    if(!platform||providerControllers.current[type]||!current||current.page>=current.totalPages)return;
    const key=providerQueryKey;
    const request=new AbortController();
    providerControllers.current[type]=request;
    setProviderRequests(previous=>({...previous,[type]:{loading:true}}));
    try{
      const page=current.page+1;
      const query=new URLSearchParams({platform,type,page:String(page),facet:filter,q:search});
      const response=await fetch(`/api/catalog?${query}`,{signal:request.signal});
      if(!response.ok)throw new Error("No se pudieron cargar más títulos.");
      const result:Omit<DiscoveryPage,"page">=await response.json();
      if(request.signal.aborted||currentProviderQuery.current!==key)return;
      setItems(previous=>mergeCatalog([...previous,...result.items]));
      setProviderPages(previous=>previous?.key===key?{key,pages:{...previous.pages,[type]:{page,totalPages:result.totalPages}}}:previous);
      setProviderRequests(previous=>({...previous,[type]:{}}));
    }catch(error){
      if(!request.signal.aborted&&currentProviderQuery.current===key)
        setProviderRequests(previous=>({...previous,[type]:{error:(error as Error).message}}));
    }finally{
      if(providerControllers.current[type]===request)delete providerControllers.current[type];
    }
  }
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 6500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!platform) return;
    let stale = false;
    setBusy(true);
    setPage(1);
    setItems([]);
    setIsDemo(false);
    setProviderRequests({});
    const timer = setTimeout(
      () => {
        Promise.all(
          ["tv", "movie"].map((type) =>
            api(
              `catalog?platform=${platform}&type=${type}&page=1&facet=${encodeURIComponent(filter)}&q=${encodeURIComponent(search)}`,
            ),
          ),
        )
          .then((data) => {
            if (stale) return;
            setItems(data.flatMap((d) => d.items));
            setIsDemo(data.some((d) => d.demo));
            setHasMore(data.some((d) => d.totalPages > 1));
            setProviderPages({key:providerQueryKey,pages:{
              tv:{page:1,totalPages:data[0].totalPages},
              movie:{page:1,totalPages:data[1].totalPages},
            }});
          })
          .catch((e) => {
            if (!stale) notify(e.message);
          })
          .finally(() => {
            if (!stale) setBusy(false);
          });
      },
      search ? 350 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
      Object.values(providerControllers.current).forEach(request=>request?.abort());
      providerControllers.current={};
    };
  }, [platform, filter, search,providerQueryKey]);
  useEffect(() => {
    if (!selected || selected.type !== "tv") return;
    let stale = false;
    let inFlight=false;
    let loaded=false;
    let checkedSeasons=Date.now();
    const controller=new AbortController();
    setEpisodes([]);
    setEpisodeWindowStart(0);
    setEpisodesLoading(true);
    setEpisodeError("");
    function refresh(){
      if(inFlight||stale||!selected)return;
      if(Date.now()-checkedSeasons>=120_000){
        checkedSeasons=Date.now();
        void fetch(metadataPath(`/api/detail/tv/${selected.id}`,selected),{signal:controller.signal,cache:"no-store"})
          .then(response=>response.ok?response.json():null).then(data=>{
            if(!stale&&Array.isArray(data?.seasons))setDetails(current=>current?.id===selected.id?
              {...current,seasons:data.seasons}:current);
          }).catch(()=>{});
      }
      inFlight=true;
      void fetch(metadataPath(`/api/season/${selected.id}/${season}`,selected),{signal:controller.signal,cache:"no-store"})
      .then(async response=>{
        if(!response.ok)throw new Error("No se pudo actualizar la temporada.");
        return response.json();
      })
      .then((d) => {
        if (!stale){loaded=true;setEpisodeError("");setEpisodes(d.episodes || []);}
      })
      .catch((e) => {
        if (!stale&&!loaded) setEpisodeError(e.message);
      }).finally(()=>{inFlight=false;if(!stale)setEpisodesLoading(false);});
    }
    refresh();
    const stop=watchEpisodeUpdates(refresh);
    return () => {
      stale = true;
      controller.abort();
      stop();
    };
  }, [selected, season]);
  function changePlatform(id:Platform|null,push:boolean){
    if(platformChange.current){
      clearTimeout(platformChange.current);
      platformChange.current=null;
    }
    if(currentPlatform.current===id){
      setPlatformLeaving(false);
      return;
    }
    const commit=()=>{
      platformChange.current=null;
      setPlatform(id);
      setPlatformLeaving(false);
      setBusy(false);
      setHasMore(false);
      setFilter("Inicio");
      setHero(0);
      setSearch("");
      if(push)history.pushState({},"",id?`?platform=${id}`:location.pathname);
      window.scrollTo({top:0});
    };
    if(currentPlatform.current&&!touchWeb()&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
      setPlatformLeaving(true);
      platformChange.current=setTimeout(commit,170);
    }else commit();
  }
  function enter(id:Platform|null){
    setGlobalSearch(false);
    setProviderType(null);
    changeHomeTab("home");
    changePlatform(id,true);
  }
  function selectTheme(next:Theme){
    setTheme(next);
    localStorage.setItem(themeKey,next);
    enter(next==="prisma"?null:next);
    setPanel(null);
  }
  const detailSources=useRef<{key:string;expires:number;promise:ReturnType<typeof resolveFast>;available:Source[];abort:AbortController;notify?:(sources:Source[])=>void}|null>(null);
  const episodeIntent=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  function targetAudio(m:Media,key:string){
    const saved=readSeriesTracks(profile,key);
    if(saved.audioLanguage||saved.audio?.language)return saved.audioLanguage||saved.audio?.language;
    const settings=readTrackSettings(profile).audio;
    return resolveTrackSettings(settings,m.originalLanguage)[0];
  }
  useEffect(()=>{
    if(!selected&&!detailSources.current?.notify){
      detailSources.current?.abort.abort();
      detailSources.current=null;
    }
    return ()=>clearTimeout(episodeIntent.current);
  },[selected,season,playing]);
  function warmDetail(item:Media,candidate?:Episode){
    if(!item.imdb)return;
    const s=candidate?.season_number,ep=candidate?.episode_number;
    const key=mediaKey(item,s,ep);
    const preferredLanguage=targetAudio(item,key);
    const searchKey=key+":"+preferredLanguage;
    if(detailSources.current?.key===searchKey&&detailSources.current.expires>Date.now())return;
    detailSources.current?.abort.abort();
    const abort=new AbortController();
    const entry:{key:string;expires:number;available:Source[];abort:AbortController;promise:ReturnType<typeof resolveFast>;notify?:(sources:Source[])=>void}={key:searchKey,abort,expires:Date.now()+45_000,available:[] as Source[],promise:resolveFast({key,type:item.type,imdb:item.imdb,tmdbId:item.tmdbId,title:item.title,year:Number(item.year)||undefined,alternateTitles:item.originalTitle?[item.originalTitle]:undefined,season:s,episode:ep,maxQuality:1080,preferredLanguage},sources=>{
      entry.available=sources;
      entry.notify?.(sources);
    },abort.signal)};
    detailSources.current=entry;
    void entry.promise.catch(()=>{if(detailSources.current===entry)detailSources.current=null;});
  }
  function planEpisodeSearch(item:Media,episode:Episode){
    if(!episodeHasAired(episode))return;
    clearTimeout(episodeIntent.current);
    episodeIntent.current=setTimeout(()=>warmDetail(item,episode),250);
  }
  useEffect(()=>{
    if(television||playing||!selected||!details||selected.id!==details.id||selected.type!==details.type)return;
    const candidate=selected.type==='tv'?episodes.find(episode=>episode.season_number===season&&episodeHasAired(episode)):undefined;
    if(selected.type==='tv'&&!candidate)return;
    const timer=window.setTimeout(()=>warmDetail(details,candidate),400);
    return()=>window.clearTimeout(timer);
  },[selected,details,season,episodes,playing,profile,television]);

  async function open(m: Media) {
    setPartyDraft(undefined);
    const poster=touchWeb()?null:document.activeElement?.closest(".prisma-poster");
    detailOpening.current=television?undefined:poster?.getBoundingClientRect();
    if(television)tvDiagnostic("title-detail");
    const version = ++detailVersion.current;
    setSelected(m);
    setDetails(m);
    setSourceList([]);
    setSourceErrors([]);
    setSeason(progress.find(p=>mediaKey(p.media)===mediaKey(m))?.season || 1);
    if (m.id > 1e12) return;
    try {
      const d = await api(metadataPath(`detail/${m.type}/${m.id}`,m));
      if (version === detailVersion.current)
        setDetails({ ...d, platform: m.platform });
    } catch (e) {
      if(version===detailVersion.current)notify((e as Error).message);
    }
  }
  async function save(m: Media) {
    try {
      const exists = watchlist.some((x) => mediaKey(x) === mediaKey(m));
      await api("watchlist", { profile, media: m, remove: exists });
      await loadState();
      notify(exists ? "Eliminado de Mi lista" : "Guardado en Mi lista");
    } catch (e) {
      notify((e as Error).message);
    }
  }
  const [nextEpisode,setNextEpisode]=useState<{from:string;episode:Episode}|null>(null);
  const preparedEpisode=useRef<{key:string;promise:Promise<Source[]>;sources?:Source[];preferredSourceId?:string;abort:AbortController}|null>(null);
  useEffect(()=>{
    const librariesChanged=()=>{
      detailSources.current?.abort.abort();
      detailSources.current=null;
      preparedEpisode.current?.abort.abort();
      preparedEpisode.current=null;
    };
    window.addEventListener("luma:library-changed",librariesChanged);
    return()=>window.removeEventListener("luma:library-changed",librariesChanged);
  },[]);
  const playingKey=playing?.key;
  const playingMedia=playing?.media;
  useEffect(()=>{
    if(!playingKey||!playingMedia)return;
    const abort=new AbortController();
    let pending=false;
    const refresh=()=>{
      if(pending)return;
      pending=true;
      void findNextEpisode(playingMedia,playingKey,abort.signal).then(episode=>{
        if(!abort.signal.aborted)setNextEpisode(current=>current?.from===playingKey&&current.episode.id===episode?.id?
          current:episode?{from:playingKey,episode}:null);
      }).catch(()=>{}).finally(()=>{pending=false;});
    };
    refresh();
    const stop=watchEpisodeUpdates(refresh);
    return()=>{stop();abort.abort();};
  },[playingKey,playingMedia]);

  const next=nextEpisode?.from===playingKey?nextEpisode?.episode:undefined;
  const nextKey=playingMedia&&next?mediaKey(playingMedia,next.season_number,next.episode_number):null;

  function loadNextSources(){
    if(!next||!nextKey||!playingMedia)return Promise.resolve([]);
    if(preparedEpisode.current?.key===nextKey)return preparedEpisode.current.promise;
    const request={
      key:nextKey,type:"tv",imdb:playingMedia.imdb,tmdbId:playingMedia.tmdbId,title:playingMedia.title,year:Number(playingMedia.year)||undefined,alternateTitles:playingMedia.originalTitle?[playingMedia.originalTitle]:undefined,season:next.season_number,
      episode:next.episode_number,maxQuality:1080,preferredLanguage:targetAudio(playingMedia,nextKey),
    };
    preparedEpisode.current?.abort.abort();
    const abort=new AbortController();
    const entry={key:nextKey,abort,promise:resolveFast(request,()=>{},abort.signal).then(result=>{
      const sources=(result.sources as Source[]).sort((a,b)=>compareSources(a,b,"tv",1080,request.preferredLanguage));
      if(preparedEpisode.current?.key===nextKey)preparedEpisode.current.sources=sources;
      return sources;
    }).catch(()=>[])};
    preparedEpisode.current=entry;
    return entry.promise;
  }

  async function resolve(m: Media, s?: number, ep?: number, restart=false, advanceFrom?:Progress, pickedEpisode?:Episode, startAt?:number) {
    const desktop=!!(window as any).multiversoDesktop;
    const android=document.documentElement.classList.contains("luma-android");
    if(android){
      performance.clearMarks("luma-play-request");
      performance.mark("luma-play-request");
    }
    if(!desktop&&!android)void loadVideoJS().catch(()=>{});
    const requestVersion=++resolveVersion.current;
    resolveSearch.current?.abort();
    const search=new AbortController();
    resolveSearch.current=search;
    const playbackPlatform=detailPlaybackPlatform(m);
    const previous=ep===undefined&&m.type==="tv"?detailProgress(m):undefined;
    setOpeningPlayback(m.type==="movie"||ep!==undefined||!!advanceFrom||!!previous?m.title:null);
    setSourceErrors([]);
    const timeout=setTimeout(()=>search.abort(new DOMException("La búsqueda de fuentes agotó el tiempo de espera.","TimeoutError")),44000);
    const signal=search.signal;
    try {
      let full = details?.id===m.id&&details.type===m.type&&details.imdb ? details : m;
      if (!full.imdb && m.id < 1e12){
        try{full=await api(metadataPath(`detail/${m.type}/${m.id}`,m));}
        catch(error){if(!web)throw error;}
      }
      if(requestVersion!==resolveVersion.current)return;
      const completed=advanceFrom||(previous&&isFinished(previous,"tv")?previous:undefined);
      if(completed){
        if(!full.seasons&&m.id<1e12)full=await api(metadataPath(`detail/tv/${m.id}`,m));
        if(requestVersion!==resolveVersion.current)return;
        const successor=await findNextEpisode({...m,seasons:full.seasons},completed.key,signal);
        if(requestVersion!==resolveVersion.current)return;
        if(!successor){await open(m);return;}
        s=successor.season_number;
        ep=successor.episode_number;
      }else if(previous){
        const [, , previousSeason,previousEpisode]=previous.key.split(":");
        s=previous.season??Number(previousSeason);
        ep=previous.episode??Number(previousEpisode);
        if(!Number.isInteger(s)||!Number.isInteger(ep)){s=undefined;ep=undefined;}
      }
      if (m.type === "tv" && ep === undefined) {
        await open(m);
        notify(
          "Selecciona una temporada y un episodio para buscar sus fuentes.",
        );
        return;
      }
      const key = mediaKey(m, s, ep);
      let earlyStarted=false;
      let candidates:Source[]=[];
      const episode=pickedEpisode??(nextKey===key?next:episodes.find(item=>selected?.id===m.id&&item.season_number===s&&item.episode_number===ep));
      const playbackMedia={...m,imdb:full.imdb,tmdbId:full.tmdbId??m.tmdbId,originalLanguage:full.originalLanguage??m.originalLanguage,originalTitle:full.originalTitle??m.originalTitle,seasons:full.seasons??m.seasons,platform:playbackPlatform,playbackEpisode:episode};
      const prepared=preparedEpisode.current;
      if(prepared&&prepared.key!==key){prepared.abort.abort();preparedEpisode.current=null;}
      const preparedSources=prepared?.key===key&&prepared.sources ? currentSources(prepared.sources) : [];
      if(preparedSources.length){
        setPlayKey(key);
        setSourceList(preparedSources);
        setPlaying({media:playbackMedia,sources:preparedSources,key,preferredSourceId:prepared?.preferredSourceId,restart,startAt});
        preparedEpisode.current=null;
        return;
      }
      const preferredLanguage=targetAudio(playbackMedia,key);
      const request={key,type:m.type,imdb:full.imdb,tmdbId:playbackMedia.tmdbId,title:m.title,year:Number(full.year||m.year)||undefined,alternateTitles:full.originalTitle?[full.originalTitle]:undefined,season:s,episode:ep,maxQuality:1080,preferredLanguage};
      const warmed=detailSources.current;
      const sameSource=(a:Source,b:Source)=>a.id===b.id||
        Boolean(a.url&&b.url&&httpIdentity(a)===httpIdentity(b)&&a.fileIdx===b.fileIdx&&(!web||
          (a.providerId??a.provider)===(b.providerId??b.provider)&&a.quality===b.quality));
      const merge=(old:Source[],updated:Source[])=>[
        ...old.map(source=>{
          const fresh=updated.find(item=>sameSource(source,item));
          return fresh?{...fresh,id:source.id}:source;
        }),
        ...updated.filter(item=>!old.some(source=>sameSource(source,item))),
      ];
      const onSources=(available:Source[])=>{
        if((!desktop&&!web)||requestVersion!==resolveVersion.current||signal.aborted||!available.length)return;
        candidates=merge(candidates,available);
        if(!earlyStarted){earlyStarted=true;setOpeningPlayback(null);}
        setPlaying(prev=>prev?.key===key&&prev.sourcesPending?
          {...prev,sources:candidates}:
          {media:playbackMedia,sources:candidates,key,restart,startAt,sourcesPending:true});
      };
      const reuse=warmed?.key===key+":"+preferredLanguage&&warmed.expires>Date.now();
      if(!reuse)warmed?.abort.abort();
      if(reuse&&warmed){
        warmed.notify=onSources;
        search.signal.addEventListener('abort',()=>warmed.abort.abort(),{once:true});
        onSources(currentSources(warmed.available));
      }
      let result;
      try{
        result=reuse&&warmed?
          await Promise.race([warmed.promise, new Promise<never>((_,reject)=>{
            if(signal.aborted)reject(signal.reason);
            else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
          })]).catch(error=>{if(signal.aborted)throw signal.reason;return resolveFast(request,onSources,signal);}):
          await resolveFast(request,onSources,signal);
        if(reuse){
          result={...result,sources:currentSources(result.sources)};
          if(!result.sources.length&&!signal.aborted)result=await resolveFast(request,onSources,signal);
        }
      }catch(error){
        if(search.signal.aborted) throw signal.reason;
        if(!earlyStarted)throw error;
        result={sources:candidates,errors:[]};
      }finally{
        if(warmed?.notify===onSources)warmed.notify=undefined;
      }
      if(requestVersion!==resolveVersion.current)return;
      if ((!web&&pickedEpisode||playing) && !result.sources.length && !candidates.length) throw new Error("No hay fuentes disponibles para este episodio.");
      if(earlyStarted&&!result.sources.length)result={...result,sources:candidates};
      setPlayKey(key);
      setSourceList(result.sources);
      setSourceErrors(
        result.errors.map((e: any) => `${e.provider}: ${e.message}`),
      );
      if (result.sources.length)
        setPlaying(prev=>earlyStarted&&prev?.key===key?
          {...prev,sources:merge(prev.sources,result.sources),sourcesPending:false}:
          {media:playbackMedia,sources:result.sources,key,restart,startAt});
      else {
        if(android)notify(result.errors.length?"No se pudo conectar con las fuentes de este título.":"No se encontraron fuentes para reproducir este título.");
        if (!selected) await open(m);
        setPlayKey(key);
        setSourceErrors(
          result.errors.length
            ? result.errors.map((e: any) => `${e.provider}: ${e.message}`)
            : [
                "No hay fuentes configuradas para este título. Añade un enlace autorizado o un complemento en Conectores.",
              ],
        );
      }
    } catch (e) {
      if(search.signal.aborted){
        if(requestVersion===resolveVersion.current&&signal.reason?.name==="TimeoutError"){
          if(android&&pickedEpisode)throw signal.reason;
          notify(signal.reason.message);
        }
        return;
      }
      if(pickedEpisode||(desktop&&playing))throw e;
      notify((e as Error).message);
    } finally {
      clearTimeout(timeout);
      if(requestVersion===resolveVersion.current)setOpeningPlayback(null);
    }
  }
  async function more() {
    if (!platform) return;
    setBusy(true);
    try {
      const result = await Promise.all(
        ["tv", "movie"].map((type) =>
          api(
            `catalog?platform=${platform}&type=${type}&page=${page + 1}&facet=${encodeURIComponent(filter)}&q=${encodeURIComponent(search)}`,
          ),
        ),
      );
      setItems((prev) => [
        ...new Map(
          [...prev, ...result.flatMap((d) => d.items)].map((m) => [
            mediaKey(m),
            m,
          ]),
        ).values(),
      ]);
      setPage(page + 1);
      setHasMore(result.some((d) => d.totalPages > page + 1));
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const saved = useMemo(()=>new Set(watchlist.map(item=>mediaKey(item))),[watchlist]);
  function selectProfile(id:string){
    if(television)tvDiagnostic("profile-selected");
    if(id!==profile){stateVersion.current++;setProgress([]);setWatchlist([]);}
    setProfile(id);
    if(television&&id!==profile){setHydratedProfile(undefined);setSocialProfile(undefined);}
    try{localStorage.setItem("multiverso-profile",id);}catch{}
    setProfileChosen(true);
    setPanel(null);
    if(setupPending.current){
      setupPending.current=false;
      try{localStorage.setItem("prisma:setup-seen","yes");}catch{}
      setSetupGuide(true);
      void api("setup-guide",{}).catch(()=>{});
    }
  }
  async function saveProfile(value:Profile,credentials?:{handle:string;pin:string;remember:boolean}){
    if(credentials){
      const legacyDefault=profiles.find(item=>item.id==="default"&&item.name==="Mi perfil"&&!item.avatar&&!item.cloud);
      const migrateLocal=!profiles.some(item=>item.cloud)?legacyDefault?.id:undefined;
      const result=await familyRequest("add",{...value,...credentials,...(migrateLocal?{localId:migrateLocal}:{})});
      if(!result.selected)throw new Error("No se pudo guardar el perfil.");
      if(result.profiles)setProfiles(result.profiles);
      setFamilyLinked(true);
      selectProfile(result.selected);
      if(result.rememberError)notify("El perfil quedó guardado. El dispositivo no pudo recordar el PIN.");
      return result.selected;
    }
    if(setupPending.current&&!profileChosen&&!familyLinked){
      const id=profiles.length===1&&profiles[0].id==="default"?profiles[0].id:value.id;
      await api("profile",{...value,id});
      setProfiles(current=>[...current.filter(item=>item.id!==id),{...value,id}]);
      selectProfile(id);
      return id;
    }
    await api("profile",value);
    setProfiles(current=>current.some(item=>item.id===value.id)?
      current.map(item=>item.id===value.id?value:item):[...current,value]);
    return value.id;
  }
  async function removeProfile(id:string){
    await api(`profile/${encodeURIComponent(id)}`,undefined,"DELETE");
    const remaining=profiles.filter(item=>item.id!==id);
    setProfiles(remaining);
    const prefix=`multiverso:series-tracks:${encodeURIComponent(id)}:`;
    for(let i=localStorage.length-1;i>=0;i--){
      const key=localStorage.key(i);
      if(key?.startsWith(prefix))localStorage.removeItem(key);
    }
    if(profile===id){
      setProgress([]);setWatchlist([]);
      const fallback=remaining[0]?.id||"default";
      setProfile(fallback);
      localStorage.setItem("multiverso-profile",fallback);
      setProfileChosen(false);
      setPanel(null);
    }
  }
  const activeProfile = profiles.find((x) => x.id === profile) || profiles[0];
  const filtered = (
    filter === "Mi lista"
      ? watchlist.filter((m) => !platform || m.platform === platform)
      : [...items, ...library.filter((m) => m.platform === platform)]
  ).filter((m) =>
    !search || filter!=="Mi lista" || m.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  const View = platform&&theme!=="prisma" ? experiences[platform] : null;
  const [globalSearch,setGlobalSearch]=useState(false);
  const [homeTab,setHomeTab]=useState<HomeTab>("home");
  const [castDialog,setCastDialog]=useState<{profile:string;sender?:{title:string;playback:()=>CastPlayback;onSent:()=>void}}>();
  const [iptv,setIptv]=useState<{profile:string;channels:LiveChannel[]}>();
  useLumaDiscord(!profileChosen||panel==="profiles"?null:
    panel==="settings"||panel==="party"||panel==="library"?panel:
    selected?"details":globalSearch?"search":platform?"catalog":
    homeTab==="movie"?"films":homeTab==="tv"?"series":homeTab);
  const [homeCategory,setHomeCategory]=useState<{category:HomeDiscoveryCategory;shelf:DiscoveryShelf;fromSearch?:boolean;provider?:Platform;mexicoOnly?:boolean}|null>(null);
  const [collectionQuery,setCollectionQuery]=useState("");
  const [onlyInProgress,setOnlyInProgress]=useState(false);
  const markingEpisodes=useRef(new Set<string>());
  function changeHomeTab(tab:HomeTab){
    setHomeCategory(null);
    setGlobalSearch(false);
    setCollectionQuery("");
    setHomeTab(tab);
    setHero(0);
    window.scrollTo({top:0});
  }
  function navigateHome(tab:HomeTab){
    if(!globalSearch&&!platform&&!homeCategory&&(homeTab===tab||(tab==="movie"&&homeTab==="tv")))return;
    const change=()=>{changeHomeTab(tab);changePlatform(null,true);};
    if(television)change();
    else navigateWithMotion(change);
  }
  function playLiveChannel(channel:LiveChannel,sources:Source[]){
    const digest=Array.from(channel.provider.id+":"+channel.id).reduce((hash,character)=>(Math.imul(hash,31)+character.charCodeAt(0))>>>0,7);
    setWatchingParty(undefined);
    setPlaying({media:{id:9_100_000_000_000+digest,live:true,type:"movie",title:channel.name,overview:"",poster:channel.logo||"",backdrop:"",year:"",rating:0,
      liveChannel:channel.type?{providerId:channel.provider.id,providerName:channel.provider.name,channelId:channel.id,channelType:channel.type}:undefined},
      sources,key:"live:"+digest,restart:true});
  }
  function openCastReceiver(){
    setPanel(null);
    setCastDialog({profile});
  }
  function openCastSender(position:()=>number,pause:()=>void){
    if(!playing)return;
    const initial=castPlayback(playing.media,playing.key,0);
    if(!initial)return;
    setCastDialog({profile,sender:{title:initial.title,playback:()=>castPlayback(playing.media,playing.key,position())??initial,
      onSent:()=>{pause();setCastDialog(undefined);notify("Enviado a la pantalla con Luma.");}}});
  }
  async function receiveCast(incoming:CastPlayback){
    setCastDialog(undefined);
    setSelected(null);
    setWatchingParty(undefined);
    if(incoming.type!=="live"){
      const {seconds,season,episode,...media}=incoming;
      await resolve({overview:"",poster:"",backdrop:"",rating:0,year:"",...media},season,episode,false,undefined,undefined,seconds);
      return;
    }
    const connected=providers.filter(item=>item.kind==="stremio"&&item.enabled&&item.url);
    const sameName=connected.filter(item=>item.name===incoming.providerName);
    const provider=connected.find(item=>item.id===incoming.providerId)??(sameName.length===1?sameName[0]:undefined);
    if(!provider){notify("Activa el mismo complemento de TV en esta pantalla.");return;}
    const channel:LiveChannel={id:incoming.channelId,name:incoming.title,provider,type:incoming.channelType,region:""};
    resolveSearch.current?.abort();
    const request=new AbortController();
    resolveSearch.current=request;
    setOpeningPlayback(channel.name);
    try{
      const {channelSources}=await import("./LiveTV");
      const sources=await channelSources(channel,request.signal);
      if(request.signal.aborted)return;
      if(!sources.length)throw new Error("El complemento no devolvió vídeo para este canal.");
      playLiveChannel(channel,sources);
    }catch(error){if(!request.signal.aborted)notify((error as Error).message);}
    finally{if(resolveSearch.current===request)setOpeningPlayback(null);}
  }
  function openCommunityMedia(attachment:CommunityMedia){
    const {season,episode,seconds,...catalog}=attachment;
    const media:Media={overview:"",backdrop:"",rating:0,year:"",poster:"",...catalog};
    if(episode!==undefined||seconds!==undefined)void resolve(media,season,episode,false,undefined,undefined,seconds);
    else void open(media);
  }
  const focusHomeSearch=()=>{
    if(television){
      setGlobalSearch(true);
      window.scrollTo({top:0,behavior:"instant"});
      requestAnimationFrame(()=>requestAnimationFrame(()=>
        document.getElementById("home-search-input")?.focus({preventScroll:true})));
      return;
    }
    if(touchWeb()){
      flushSync(()=>setGlobalSearch(true));
      window.scrollTo({top:0,behavior:"instant"});
      document.getElementById("home-search-input")?.focus({preventScroll:true});
      return;
    }
    setGlobalSearch(true);
    window.scrollTo({top:0});
    requestAnimationFrame(()=>document.getElementById("home-search-input")?.focus());
  };
  function browseSearchGenre(category:HomeDiscoveryCategory){
    changePlatform(null,true);
    setHomeCategory({category,shelf:{items:[],page:0,totalPages:1},fromSearch:true,mexicoOnly:true});
    setGlobalSearch(false);
    window.scrollTo({top:0});
  }
  const profileActions=<nav className="luma-profile-tools" aria-label="Accesos del perfil">
      <button type="button" data-tv-initial aria-label="Ajustes" title="Ajustes" onClick={()=>setPanel("settings")}><Settings2 size={20}/></button>
      <button type="button" aria-label="Historial" title="Historial" onClick={()=>navigateHome("history")}><History size={20}/></button>
      <button type="button" aria-label="Cambiar de perfil" title="Cambiar de perfil" onClick={()=>{setOpenProfileGroup(false);setPanel("profiles");}}><UserRound size={20}/></button>
      {television&&<button type="button" aria-label="Recibir en esta pantalla" title="Recibir en esta pantalla" onClick={openCastReceiver}><Cast size={20}/></button>}
      {ownCloudProfile&&<>
        <button type="button" aria-label="Ver juntos" title="Ver juntos" onClick={()=>setPanel("party")}><UsersRound size={20}/></button>
        <button type="button" aria-label="Grupos" title="Grupos" onClick={()=>{setShareEpisode(undefined);setPanel("groups");}}><MessagesSquare size={20}/><Unread count={messageCount}/></button>
        <button type="button" aria-label="Notificaciones" title="Notificaciones" onClick={()=>setPanel("inbox")}><Bell size={20}/><Unread count={inviteCount}/></button>
      </>}
  </nav>;
  useEffect(()=>{
    if(!profileChosen||playing)return;
    const shortcut=(event:KeyboardEvent)=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"){
        if(document.querySelector("dialog[open]"))return;
        event.preventDefault();
        focusHomeSearch();
      }
    };
    window.addEventListener("keydown",shortcut);
    return()=>window.removeEventListener("keydown",shortcut);
  },[profileChosen,playing]);
  const normalizeTitle=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase("es");
  const filteredQuery=useDeferredValue(collectionQuery);
  const term=normalizeTitle(filteredQuery.trim());
  const titleMatches=(media:Media)=>!term||normalizeTitle(media.title).includes(term);
  function detailPlaybackPlatform(media:Media){
    return media.platform??(globalSearch?undefined:platform??undefined);
  }
  function detailProgress(media:Media){
    return latestByTitle(progress.filter(record=>record.seconds>0&&mediaKey(record.media)===mediaKey(media)))[0];
  }
  function playDetail(media:Media){
    if(media.type!=="tv"||detailProgress(media))return resolve(media);
    const first=episodes.find(item=>item.season_number===1&&item.episode_number===1);
    return resolve(media,1,1,false,undefined,first);
  }
  const recentHistory=useMemo(()=>latestByTitle(progress),[progress]);
  const continueWatching=recentHistory.filter(record=>record.seconds>0&&
    (record.media.type==="tv"||!isFinished(record,"movie"))).slice(0,5);
  const featured=mergeCatalog([
    ...continueWatching.map(record=>record.media),
    ...discovery.tv.items.filter(media=>media.backdrop),
    ...discovery.movie.items.filter(media=>media.backdrop),
  ]).slice(0,5);
  const [featuredKey,setFeaturedKey]=useState<string|null>(null);
  const pinnedIndex=featured.findIndex(item=>mediaKey(item)===featuredKey);
  const featuredIndex=Math.max(0,pinnedIndex);
  const lead=featured[featuredIndex];
  const leadKey=lead?mediaKey(lead):null;
  useEffect(()=>{if(leadKey&&pinnedIndex<0)setFeaturedKey(leadKey);},[leadKey,pinnedIndex]);
  const leadProgress=lead&&continueWatching.find(record=>mediaKey(record.media)===mediaKey(lead));
  const leadEpisode=leadProgress?.episode??leadProgress?.key.split(":")[3];
  const leadSeason=leadProgress?.season??leadProgress?.key.split(":")[2];
  const leadMeta=leadProgress?[
    leadEpisode?`T${leadSeason} · E${leadEpisode}`:null,
    leadProgress.media.playbackEpisode?.name,
    isFinished(leadProgress,leadProgress.media.type)?"Visto":leadProgress.duration>leadProgress.seconds?
      `Quedan ${Math.ceil((leadProgress.duration-leadProgress.seconds)/60)} min`:null,
  ].filter(Boolean).join(" · "):undefined;
  const visibleProviders=providers.filter(p=>p.name.toLocaleLowerCase("es").includes(sourceFilter.trim().toLocaleLowerCase("es")));
  const addonGroups=(["stremio","nuvio"] as const).filter(platform=>!web||platform==="stremio").map(platform=>{
    const includes=(p:ProviderConfig)=>(p.kind==="stremio"||p.kind==="nuvio-plugin")&&(p.addonPlatform??"stremio")===platform;
    return {platform, rows:visibleProviders.filter(includes),
      active:providers.filter(p=>includes(p)&&p.enabled&&p.url).length};
  });
  async function installAddon(url:string, platform:"stremio"|"nuvio"){
    await api("provider",{id:crypto.randomUUID(),name:"",kind:"stremio",addonPlatform:platform,url,priority:5,enabled:true});
    await loadState();
    notify("Complemento activo. Luma lo consultará al buscar fuentes.");
  }
  function renderProviderList(rows:ProviderConfig[]){
    return <div className="provider-list">
      {rows.map(p=><div key={p.id}>
        <div>
          <strong>{p.name}</strong>
          <small><span className="connector-state" data-enabled={p.enabled}>
            {p.kind==="nuvio-plugin"&&!p.url?"No disponible":p.kind==="stremio"&&!p.url?"Por configurar":p.enabled?"Activo":"Pausado"}
          </span>{p.builtin&&" · Preinstalado"}</small>
          {p.setupNote&&<small className="connector-note">{p.setupNote}</small>}
        </div>
        <div className="settings-source-actions">
          <label className="settings-source-priority">
            Prioridad
            <select aria-label={`Prioridad de ${p.name}`} value={p.priority} disabled={prioritySaving.has(p.id)}
              onChange={async event=>{
                const priority=Number(event.currentTarget.value);
                if(priority===p.priority||pendingPriorities.current.has(p.id))return;
                pendingPriorities.current.add(p.id);
                setPrioritySaving(new Set(pendingPriorities.current));
                try {
                  await api("provider-priority",{id:p.id,priority});
                  await loadState();
                } catch(error){notify((error as Error).message);}
                finally {
                  pendingPriorities.current.delete(p.id);
                  setPrioritySaving(new Set(pendingPriorities.current));
                }
              }}>
              {Array.from({length:11},(_,priority)=><option key={priority} value={priority}>{priority}</option>)}
            </select>
          </label>
          {((p.kind!=="stremio"&&p.kind!=="nuvio-plugin")||p.url)&&<button type="button" onClick={async ()=>{
            try {
              await api("provider-toggle",{id:p.id,enabled:!p.enabled});
              await loadState();
            } catch(error){notify((error as Error).message);}
          }}>{p.enabled?"Pausar":"Activar"}</button>}
          {p.kind==="stremio"&&!p.url&&p.configureUrl&&
            <a href={p.configureUrl} target="_blank" rel="noopener noreferrer">Abrir configuración</a>}
          {p.kind==="stremio"&&<button type="button" onClick={()=>{
            setConnectorError("");
            setConnectorEditor(p);
          }}>Configurar</button>}
          {p.kind!=="nuvio-plugin"&&<button type="button" aria-label={`Eliminar ${p.name}`} onClick={async ()=>{
            try {
              await api(`provider/${p.id}`,undefined,"DELETE");
              await loadState();
            } catch(error){notify((error as Error).message);}
          }}><Trash2 size={18}/></button>}
        </div>
      </div>)}
      {!rows.length&&<p className="muted">{sourceFilter?"No hay conectores con ese nombre.":"Todavía no hay complementos añadidos."}</p>}
    </div>;
  }
  function renderAddonCatalogs(rows:ProviderConfig[]){
    const active = rows.filter(p=>p.kind==="stremio"&&p.enabled&&p.url&&(!web||p.addonCatalogs!==false));
    return active.length>0&&<details className="settings-add-source"><summary>Explorar catálogos</summary>
      {active.map(p=><AddonBrowser key={p.id} provider={p} openInLuma={web?media=>{setPanel(null);void open(media);}:undefined}
        onPlay={(media,sources,key,preferredSourceId)=>{
          setPanel(null);
          setPlaying({media,sources,key,preferredSourceId});
        }}/>)}
    </details>;
  }
  const detailTheme=theme==="prisma"?"prisma":selected?.platform||platform||theme;
  const historyItems=useMemo(()=>recentHistory.filter(record=>titleMatches(record.media)&&
    (!onlyInProgress||!isFinished(record,record.media.type))),[recentHistory,onlyInProgress,term]);
  const listItems=useMemo(()=>watchlist.filter(titleMatches),[watchlist,term]);
  function playHistory(record:Progress,restart=false){
    const [, , season,episode]=record.key.split(":");
    void resolve(record.media,record.season??(season?Number(season):undefined),
      record.episode??(episode?Number(episode):undefined),restart,
      !restart&&record.media.type==="tv"&&isFinished(record,"tv")?record:undefined)
      .catch(error=>notify(error instanceof Error?error.message:"No se pudo iniciar la reproducción."));
  }
  async function removeHistory(record:Progress){
    const scope=record.platform||record.media.platform||"library";
    try{
      const query=new URLSearchParams({profile,scope,key:record.key});
      if(record.media.type==="tv")query.set("series",String(record.media.id));
      await api(`progress?${query}`,undefined,"DELETE");
      setProgress(items=>items.filter(item=>record.media.type==="tv"?
        mediaKey(item.media)!==mediaKey(record.media):
        item.key!==record.key||(item.platform||item.media.platform||"library")!==scope));
      notify("Entrada eliminada del historial.");
    }catch(error){notify((error as Error).message);}
  }
  async function markEpisodeWatched(media:Media,episode:Episode,prior?:Progress){
    const key=mediaKey(media,episode.season_number,episode.episode_number);
    if(markingEpisodes.current.has(key)||(prior&&isFinished(prior,"tv")))return;
    const duration=prior?.duration||(episode.runtime&&episode.runtime>0?episode.runtime*60:1);
    const record:Progress={key,media,platform:media.platform,season:episode.season_number,episode:episode.episode_number,
      seconds:duration,duration,updatedAt:new Date().toISOString(),playback:prior?.playback};
    const revision=stateVersion.current;
    markingEpisodes.current.add(key);
    try{
      await api("progress",{...record,profile});
      if(revision===stateVersion.current)setProgress(items=>[record,...items.filter(item=>item.key!==key)]);
    }catch(error){notify((error as Error).message);}
    finally{markingEpisodes.current.delete(key);}
  }
  const releaseNotice = useReleaseNotice(profilesLoaded && profileChosen && (!television||panel==="settings"),
    !setupGuide && !panel && !playing && !selected, !television);
  const showReleaseNotice=()=>{
    if(television)tvDiagnostic("release-notes");
    releaseNotice.setOpen(true);
  };
  const lumaUpdate = useLumaUpdate();
  const nuve=television?providers.find(provider=>provider.id==="943f5671-9627-433f-87db-1f11b8bb4197"):undefined;
  async function renewMetadata(){
    try {
      await api("refresh",{});
      notify("Caché invalidada. Se actualizará al abrir una experiencia.");
    } catch(e){notify((e as Error).message);}
  }
  if(!profileChosen&&profilesLoaded)return <><PrismaSounds quietStart/><WindowControls standalone/><ProfilePicker initial profiles={profiles} active={profile}
    onSelect={selectProfile} onSave={saveProfile} onRemove={removeProfile} onChanged={loadState}/>
    {television&&<button className="tv-profile-diagnostic" onClick={()=>tvDiagnostic("show")}>Diagnóstico de TV</button>}</>;
  if(!profilesLoaded&&!toast)return <main className="startup-loading"><WindowControls standalone/><span role="status" aria-label="Cargando"/></main>;
  return (
    <>
      <div className="prisma-app" data-view={globalSearch?"search":platform?"platform":homeCategory?"category":homeTab}
        data-tv-view={television?JSON.stringify([profile,globalSearch?"search":homeCategory?.category.id||platform||homeTab]):undefined}>
      <PrismaSounds quietStart={television||compactWeb}/>
      {releaseNotice.open && releaseNotice.release && <LumaReleaseNotice release={releaseNotice.release} close={()=>releaseNotice.setOpen(false)}/>}
      <LumaUpdatePrompt update={lumaUpdate} visible={!releaseNotice.open && !setupGuide && !panel && !playing && !openingPlayback && !selected}/>

      <header className="prisma-nav">
        {television?<div className="prisma-brand" aria-label="Luma"><img src="/prisma-mark.svg" width={27} height={27} alt=""/><span>luma.</span></div>:
        <button className="prisma-brand" aria-label="Volver al inicio de Luma" onClick={()=>navigateHome("home")}>
          <img src="/prisma-mark.svg" width={27} height={27} alt=""/><span>luma.</span>
        </button>}
        <PrismaNavigation television={television} active={globalSearch||homeCategory?.fromSearch?"search":!platform&&!homeCategory?(homeTab==="tv"?"movie":homeTab):undefined}
          onSelect={tab=>tab==="search"?focusHomeSearch():navigateHome(tab)}/>
        <div className="prisma-nav-tools">
          <button className="prisma-profile luma-inbox-button" title="Tu perfil" aria-label="Tu perfil"
            aria-current={!globalSearch&&!platform&&homeTab==="profile"?"page":undefined} onClick={()=>navigateHome("profile")}>
            <ProfileAvatar profile={activeProfile}/>
            <Unread count={messageCount+inviteCount}/>
          </button>
          <WindowControls/>
        </div>
      </header>
      <div key={globalSearch?"search":homeCategory?.category.id||platform||(homeTab==="tv"||homeTab==="movie"?"catalog":homeTab)} className={`platform-transition${platformLeaving?" is-leaving":""}`}>
      {globalSearch?<main className="prisma-search minimal-home">
        <GlobalSearch compact open={open} close={()=>setGlobalSearch(false)} explore={<div className="search-explore">
          <section aria-label="Explorar géneros">
            <h2>Explorar géneros</h2>
            <div className="luma-genre-tiles">{searchPicks.map(({icon:Icon,tone,description,...category})=>
              <button type="button" key={category.id} data-tone={tone} onClick={()=>browseSearchGenre(category)}>
                <Icon size={27} aria-hidden="true"/><span><strong>{category.title}</strong><small>{description}</small></span><ChevronRight size={17} aria-hidden="true"/>
              </button>)}</div>
            <details className="luma-more-genres"><summary>Todos los géneros <ChevronDown size={16} aria-hidden="true"/></summary>
              <div className="search-genres">{searchGenreCategories.map(category=>
                <button type="button" key={category.id} onClick={()=>browseSearchGenre(category)}>{category.title}<ChevronRight size={16}/></button>)}</div>
            </details>
          </section>
          <PosterShelf title="Populares ahora" items={mergeCatalog([
            ...discovery.movie.items.slice(0,6),...discovery.tv.items.slice(0,6),
          ])} onOpen={open}/>
        </div>}
          cinema={{play:media=>void resolve(media),save:media=>void save(media),saved}}/>
      </main>:homeCategory&&(!platform||homeCategory.provider===platform)?<CategoryCatalog category={homeCategory.category} initial={homeCategory.shelf} mexicoOnly={homeCategory.mexicoOnly}
        onOpen={open} provider={homeCategory.provider} backLabel={homeCategory.provider?platforms.find(item=>item.id===homeCategory.provider)?.name:homeCategory.fromSearch?"Buscar":"Inicio"} onBack={()=>{if(homeCategory.provider){setHomeCategory(null);window.scrollTo({top:0});}else if(homeCategory.fromSearch){setHomeCategory(null);focusHomeSearch();}else changeHomeTab("home");}}/>:platform&&View ? (
        <>
          {isDemo && (
            <div className="demo-note">
              Selección orientativa. La disponibilidad por plataforma en México se consulta con TMDB.
            </div>
          )}
          {busy && <div className="catalog-loading" role="status">Cargando catálogo…</div>}
          {View && (
            <Suspense fallback={<PosterSkeleton rail/>}>
            <View
              key={platform}
              platform={platform}
              demo={isDemo}
              progress={progress}
              resume={playHistory}
              search={search}
              setSearch={setSearch}
              showProfile={() => navigateHome("profile")}
              showLibrary={() => setPanel("library")}
              profileName={activeProfile?.name}
              items={filtered}
              filter={filter}
              setFilter={(s) => {
                setFilter(s);
                setHero(0);
              }}
              open={open}
              play={resolve}
              save={save}
              saved={saved}
              hero={hero}
              setHero={setHero}
            />
            </Suspense>
          )}
          <div className="load-more">
            {hasMore && (search || filter === "Mi lista") && (
              <button className="secondary" disabled={busy} onClick={more}>
                Cargar más títulos
              </button>
            )}
            {!filtered.length && (
              <p>No encontramos títulos para esta selección.</p>
            )}
          </div>
        </>
      ) : !platform&&homeTab==="live"?<Suspense fallback={<p className="luma-live-loading" role="status">Abriendo TV…</p>}>
        <LiveTV key={profile} providers={providers} playlist={iptv?.profile===profile?iptv.channels:[]} onPlaylist={channels=>setIptv({profile,channels})} onSettings={()=>{setSettingsTab("sources");setPanel("settings");}} onPlay={playLiveChannel} playbackOpen={!!playing?.media.live}/>
      </Suspense> : !platform&&(homeTab==="community"||homeTab==="profile")&&activeProfile?<Suspense fallback={null}><Community key={profile+homeTab} profile={activeProfile} watchlist={watchlist}
        personal={homeTab==="profile"} profileActions={homeTab==="profile"?profileActions:undefined}
        progress={progress} onProfiles={()=>navigateHome("profile")} onOpen={openCommunityMedia}/></Suspense>
        : platform||homeTab==="movie"||homeTab==="tv"?(()=>{
        const type=platform?(providerType??(filtered.some(media=>media.type==="movie")?"movie":"tv")):homeTab as CatalogType;
        const catalog=discovery[type];
        const provider=platforms.find(item=>item.id===platform);
        const results=(platform?mergeCatalog(filtered.filter(media=>media.type===type)):catalog.items).filter(media=>!catalogProgram(media));
        const loading=platform?busy:!catalog.page&&!discoveryError;
        const providerPage=providerPages?.key===providerQueryKey?providerPages.pages[type]:undefined;
        const continuation=platform?{
          more:!!providerPage&&providerPage.page<providerPage.totalPages,
          loading:!!providerRequests[type]?.loading,error:providerRequests[type]?.error,load:()=>void moreProvider(type),
        }:{
          more:catalog.page>0&&catalog.page<catalog.totalPages,loading:!!discoveryBusy[type],
          error:discoveryMoreError[type],load:()=>void moreDiscovery(type),
        };
        return <main className="prisma-grid-page" data-provider-catalog={provider?.id} style={provider?{"--catalog-accent":provider.accent} as React.CSSProperties:undefined}>
          <header className="prisma-grid-heading">
            {provider&&<ProviderLogo provider={provider.id}/>}
            <h1>{provider?.name??"Catálogo"}</h1>
          </header>
          {provider&&!busy&&!isDemo&&<div className="prisma-platform-collections">
            {(["tv","movie"] as const).map(kind=><PosterShelf key={kind}
              title={`Top 10 · ${catalogTypeLabels[kind]} en ${provider.name}`}
              items={mergeCatalog(items.filter(media=>media.type===kind&&!catalogProgram(media))).slice(0,10)} onOpen={open} ranked/>)}
            <p className="prisma-ranking-source">Por popularidad en TMDB</p>
            <DiscoveryShelves provider={provider.id} categories={platformCollections(provider.id,provider.name)}
              onOpen={open} onBrowse={(category,shelf)=>{
                setHomeCategory({category,shelf,provider:provider.id});
                window.scrollTo({top:0});
              }}/>
          </div>}
          {provider&&<h2 className="prisma-platform-all">Todo el catálogo</h2>}
          <LiquidSwitch className="prisma-type-switch" label="Tipo de catálogo" value={type}
            options={(['movie','tv'] as const).map(value=>({value,label:catalogTypeLabels[value]}))}
            onChange={value=>{if(platform)setProviderType(value);else changeHomeTab(value);}}/>
          {!platform&&discoveryError&&<p className="prisma-catalog-status" role="status">{discoveryError} <button onClick={()=>setDiscoveryRetry(value=>value+1)}>Reintentar</button></p>}
          {results.length>0&&<PosterGrid items={results} onOpen={open}/>}
          {loading&&(results.length?<p className="prisma-catalog-status" role="status">Cargando catálogo…</p>:<PosterSkeleton/>)}
          {!loading&&!results.length&&<p className="prisma-catalog-status">No hay títulos en esta selección.</p>}
          <CatalogContinuation key={`${providerQueryKey}:${type}`} {...continuation} page={platform?providerPage?.page:catalog.page}/>
        </main>;
      })(): (
        <div className="minimal-home">
          <main className={homeTab==="home"?"prisma-cinema-main":`minimal-main${homeTab==="history"?" history-main":homeTab==="list"?" watchlist-main":""}`}>
            {homeTab==="home"?<>
              {lead&&<PrismaSpotlight media={lead} meta={leadMeta} overview={leadProgress?.media.playbackEpisode?.overview} autoRotate
                suspended={!!(selected||panel||playing||openingPlayback)}
                label={television&&lead.type==="tv"?"Ver serie":leadProgress?isFinished(leadProgress,"tv")?"Siguiente episodio":"Continuar":"Reproducir"}
                onPlay={()=>television&&lead.type==="tv"?void open(lead):leadProgress?playHistory(leadProgress):void resolve(lead)}
                onOpen={()=>void open(lead)} onSave={()=>void save(lead)} saved={saved.has(mediaKey(lead))}
                position={{index:featuredIndex,total:featured.length,
                  nextMedia:featured[(featuredIndex+1)%featured.length],
                  select:index=>{if(index!==featuredIndex)setFeaturedKey(mediaKey(featured[index]));},
                  next:()=>setFeaturedKey(mediaKey(featured[(featuredIndex+1)%featured.length]))}}/>}
              <div className="prisma-cinema-shelves">
              {continueWatching.length>0&&<section className="home-continue" aria-labelledby="home-continue-title">
                <header>
                  <h2 id="home-continue-title">Continuar viendo</h2>
                  <button onClick={()=>{
                    setOnlyInProgress(false);
                    changeHomeTab("history");
                    requestAnimationFrame(()=>document.getElementById("home-history-title")?.focus());
                  }}>Ver todo <ChevronRight size={14}/></button>
                </header>
                <ul>
                  {continueWatching.map(record=>{
                    const {media}=record;
                    const season=record.season??record.key.split(":")[2];
                    const episode=record.episode??record.key.split(":")[3];
                    const finished=isFinished(record,media.type);
                    const remaining=Math.ceil(Math.max(0,record.duration-record.seconds)/60);
                    const label=episode?`T${season} · E${episode}`:media.type==="movie"?"Película":"Serie";
                    const resume=()=>void playHistory(record);
                    return <li key={mediaKey(media)}>
                      <article className="continue-card">
                        <ContinuePreview media={media} enabled={!television&&!compactWeb&&!(selected||panel||playing||openingPlayback)}>
                        <button className="continue-cover" data-tv-key={television?mediaKey(media):undefined} onClick={television?()=>void open(media):resume}
                          aria-label={`${television?"Ver ficha de":finished?"Siguiente episodio de":"Continuar"} ${media.title}`}>
                          <Artwork src={media.backdrop||media.poster}/>
                          {!television&&<CoverTitle media={media} enabled/>}
                          <progress aria-label="Progreso" max={Math.max(1,record.duration)}
                            value={Math.min(record.seconds,Math.max(1,record.duration))}/>
                        </button>
                        </ContinuePreview>
                        <div className="continue-caption">
                          <strong title={media.title}>{media.title}</strong>
                          <small>{label}{finished?" · Visto":remaining?` · Quedan ${remaining} min`:""}</small>
                        </div>
                        {!television&&<div className="continue-actions">
                          <button type="button" className="continue-play" onClick={resume} aria-label={`Continuar ${media.title}`}>
                            <Play size={14} fill="currentColor"/> {finished?"Siguiente":"Continuar"}
                          </button>
                          <button type="button" onClick={()=>void open(media)} aria-label={`Información de ${media.title}`} title="Más información"><Info size={16}/></button>
                          <button type="button" onClick={()=>void save(media)} aria-label={saved.has(mediaKey(media))?"Quitar de Mi lista":"Guardar en Mi lista"}
                            aria-pressed={saved.has(mediaKey(media))} title={saved.has(mediaKey(media))?"Quitar de Mi lista":"Guardar en Mi lista"}>
                            {saved.has(mediaKey(media))?<Check size={16}/>:<Plus size={16}/>}
                          </button>
                        </div>}
                      </article>
                    </li>;
                  })}
                </ul>
              </section>}
              <Suspense fallback={null}><Lumine key={profile} profile={profile} television={television} progress={progress}
                notes={watchnotes?.profile===profile?watchnotes.entries:[]} watchlist={watchlist} onOpen={open}/></Suspense>
              {discoveryReady&&discovery.movie.demo&&<section className="prisma-shelf" aria-label="Probar reproducción">
                <header><h2>Prueba el reproductor</h2></header>
                <button type="button" className="secondary" onClick={()=>void resolve(playbackExample)}>
                  <Play size={16}/> Reproducir vídeo de prueba
                </button>
              </section>}
              <ProvidersRow onOpen={enter}/>
              {(["movie","tv"] as const).map(type=><PosterShelf key={type}
                title={discovery[type].demo?`${catalogTypeLabels[type]} para explorar`:`${catalogTypeLabels[type]} populares`}
                items={discovery[type].items.filter(media=>!catalogProgram(media))} onOpen={open} onMore={()=>changeHomeTab(type)}
                pagination={{more:discovery[type].page>0&&discovery[type].page<discovery[type].totalPages,
                  loading:!!discoveryBusy[type],error:discoveryMoreError[type],load:()=>void moreDiscovery(type)}}/>)}
              {watchnotes?.profile===profile&&(!television||socialReady)&&<RecommendationShelves key={profile} progress={progress}
                notes={watchnotes.entries} watchlist={watchlist} onOpen={open}/>}
              {discoveryError&&<p className="prisma-catalog-status" role="status">{discoveryError} <button onClick={()=>setDiscoveryRetry(value=>value+1)}>Reintentar</button></p>}
              {discoveryReady&&<DiscoveryShelves categories={television?tvHighlights:undefined} onOpen={open}
                onBrowse={(category,shelf)=>{setHomeCategory({category,shelf});window.scrollTo({top:0});}}/>}
              {television&&discoveryReady&&<Suspense fallback={null}><MexicanDiscovery onOpen={open} onBrowse={category=>{
                setHomeCategory({category,mexicoOnly:true,shelf:{items:[],page:0,totalPages:1}});
                window.scrollTo({top:0,behavior:"instant"});
              }}/></Suspense>}
              <details className="spanish-streaming">
                <summary>Series gratis en español</summary>
                <div>
                  <a href="https://vix.com/es-es/ondemand" target="_blank" rel="noreferrer">ViX <ArrowUpRight size={14}/></a>
                  <a href="https://plutotv.com.mx/welcome" target="_blank" rel="noreferrer">Pluto TV México <ArrowUpRight size={14}/></a>
                  <a href="https://www.canela.tv/" target="_blank" rel="noreferrer">Canela.TV <ArrowUpRight size={14}/></a>
                </div>
              </details>
              </div>
            </>:homeTab==="list"?<WatchList key={profile} items={listItems} noteEntries={watchnotes?.profile===profile?watchnotes.entries:[]}
                query={collectionQuery} setQuery={setCollectionQuery} onOpen={open} onRemove={save} onSave={async entry=>{
                  await api("watchnote",{profile,...entry});
                  setWatchnotes(previous=>previous?.profile===profile?{profile,entries:[
                    ...previous.entries.filter(item=>item.key!==entry.key),entry,
                  ]}:previous);
                }}/>:<section key={homeTab} className="minimal-collection history-collection">
              <h1 id="home-history-title" tabIndex={-1}>Historial</h1>
              <div className="collection-tools">
                <label><Search size={17}/><input type="search" aria-label="Filtrar títulos"
                  placeholder="Filtrar títulos…" value={collectionQuery} onChange={event=>setCollectionQuery(event.target.value)}/></label>
                <button aria-pressed={onlyInProgress} onClick={()=>setOnlyInProgress(value=>!value)}>En progreso</button>
              </div>
              {historyItems.length?<ul className="history-grid">{historyItems.map((record,index)=>{
                  const finished=isFinished(record,record.media.type);
                  const action=finished?(record.media.type==="tv"?"Siguiente episodio":"Volver a ver"):"Continuar";
                  const episode=record.episode??record.key.split(":")[3];
                  const season=record.season??record.key.split(":")[2];
                  const title=record.media.title;
                  const platformId=record.platform||record.media.platform;
                  const platformName=platforms.find(item=>item.id===platformId)?.name;
                  return <li className="history-card" key={mediaKey(record.media)}
                    style={{animationDelay:`${Math.min(index,7)*32}ms`}}>
                    <button className="history-art" onClick={()=>television?void open(record.media):playHistory(record)}
                      aria-label={`${television?"Ver ficha de":action} ${title}`}>
                      <Artwork src={record.media.backdrop||record.media.poster}/>
                      <span className="history-play" aria-hidden="true"><Play size={20} fill="currentColor"/></span>
                    </button>
                    <div className="history-card-body">
                      <h2 title={title}>{title}</h2>
                      <p className="history-meta">{[episode?`T${season} · E${episode}`:"Película",platformName].filter(Boolean).join(" · ")}</p>
                      <div className="history-progress">
                        <progress aria-label="Progreso" max={Math.max(1,record.duration)} value={finished?record.duration:Math.min(record.seconds,record.duration)}/>
                        <span>{finished?"Visto":`${clockTime(record.seconds)} / ${clockTime(record.duration)}`}</span>
                      </div>
                      <div className="history-actions">
                        <button className="history-continue" onClick={()=>playHistory(record)}>
                          <Play size={15} fill="currentColor"/>{action}
                        </button>
                        {!finished&&<button onClick={()=>playHistory(record,true)} title="Desde el inicio" aria-label={`Reiniciar ${title}`}><RefreshCw size={16}/></button>}
                        <button onClick={()=>void removeHistory(record)} title="Quitar del historial" aria-label={`Quitar ${title} del historial`}><X size={17}/></button>
                      </div>
                    </div>
                  </li>;
                })}</ul>:<p className="history-empty">{progress.length?"No hay títulos con este filtro.":"Tu historial de reproducción aparecerá aquí."}</p>
              }
            </section>}
          </main>
        </div>
      )}
      {platform&&<footer className="global-footer">
        <span>
          Luma · Prototipo personal de estudio. Sin afiliación a los
          servicios representados.
        </span>
        <span>
          Metadatos:{" "}
          <a
            href="https://www.themoviedb.org/"
            target="_blank"
            rel="noreferrer"
          >
            TMDB
          </a>{" "}
          · Disponibilidad:{" "}
          <a href="https://www.justwatch.com/" target="_blank" rel="noreferrer">
            JustWatch
          </a>{" "}
          · México
        </span>
      </footer>}
      </div>
      </div>
      {busy && !globalSearch && (
        <div className="busy-bar" role="status">
          Cargando…
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
          <button aria-label="Cerrar aviso" onClick={() => setToast("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {panel === "profiles" && (
        <Modal title="Perfiles" className="social-modal social-profiles" close={()=>setPanel(null)} wide>
          <ProfilePicker initialFamily={openProfileGroup} profiles={profiles} active={profile} onSelect={selectProfile} onSave={saveProfile} onRemove={removeProfile} onChanged={loadState}/>
        </Modal>
      )}
      {panel === "library" && (
        <Modal title="Mi biblioteca" close={() => setPanel(null)} wide>
          <div className="library-content">
            {library.length > 0 ? (
              <Shelf
                title={web?"Cine abierto y videos propios":"Videos propios"}
                items={library}
                onOpen={(m) => {
                  setPanel(null);
                  void open(m);
                }}
              />
            ) : (
              <p className="muted">
                Tu biblioteca está lista para su primer video.
              </p>
            )}
            <form
              className="form"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                try {
                  await api("library", {
                    title: f.get("title"),
                    url: f.get("url"),
                    subtitle: f.get("subtitle") || undefined,
                    authorized: f.get("authorized") === "on",
                    platform: f.get("platform") || undefined,
                  });
                  await loadState();
                  notify("Video añadido a tu biblioteca");
                  form.reset();
                } catch (e) {
                  notify((e as Error).message);
                }
              }}
            >
              <h3>Agregar un video autorizado</h3>
              <div className="form-row">
                <label>
                  Título
                  <input
                    name="title"
                    required
                    placeholder="Mi película, viaje o cortometraje"
                  />
                </label>
                <label>
                  Experiencia
                  <select name="platform">
                    <option value="">Biblioteca personal</option>
                    {platforms.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                URL del video, HLS o DASH
                <input
                  name="url"
                  type="url"
                  required
                  placeholder="https://mi-servidor/video.m3u8"
                />
              </label>
              <label>
                Subtítulos WebVTT (opcional)
                <input
                  name="subtitle"
                  type="url"
                  placeholder="https://mi-servidor/subtitulos.vtt"
                />
              </label>
              <label className="checkbox">
                <input name="authorized" type="checkbox" required />
                Tengo autorización para reproducir este contenido.
              </label>
              <button className="primary">
                <Plus size={18} /> Agregar video
              </button>
            </form>
            <p className="muted">
              El servidor de video debe permitir CORS. Para archivos de tu
              equipo, sírvelos desde un servidor multimedia accesible.
            </p>
            <button
              className="text-button"
              onClick={async () => {
                try {
                  await api("library", {
                    title: "Big Buck Bunny · muestra abierta",
                    url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
                    authorized: true,
                  });
                  await loadState();
                  notify("Muestra abierta añadida");
                } catch (e) {
                  notify((e as Error).message);
                }
              }}
            >
              Añadir Big Buck Bunny para probar el reproductor
            </button>
          </div>
        </Modal>
      )}
      {panel === "settings" && (
        <Modal title="Ajustes" className="prisma-settings-modal" close={() => setPanel(null)} wide>
          <nav className="settings-tabs" aria-label="Secciones de ajustes">
            {([["general","General"],["languages","Idiomas"],["sources","Fuentes"],["library","La biblioteca"]] as const).map(([id,label])=><button key={id} type="button"
              aria-pressed={settingsTab===id} aria-controls={"settings-"+id} onClick={()=>{
                setSettingsTab(id);if(settingsBody.current)settingsBody.current.scrollTop=0;
              }}>{label}</button>)}
          </nav>
          <div className="settings-scroll" ref={settingsBody}>
          <section className="settings-section" id="settings-general" hidden={settingsTab!=="general"}>
          {!television && !web && <LumaReleaseSetting release={releaseNotice.release} show={()=>releaseNotice.setOpen(true)} update={lumaUpdate}/>}
          {web&&<p className="web-capabilities">En iPhone y iPad, abre Compartir en Safari y toca «Añadir a pantalla de inicio».</p>}
          <h3>Experiencia</h3>
          <section className="prisma-appearance" aria-labelledby="prisma-appearance-heading">
            <div>
              <h3 id="prisma-appearance-heading">Apariencia</h3>
              <p>Elige qué diseño abre Luma. Los temas de plataforma también activan sus diseños propios al explorar.</p>
            </div>
            <MenuSelect label="Tema de inicio" value={theme} onChange={value=>selectTheme(value as Theme)}
              options={[{label:"Luma",value:"prisma"},...platforms.map(item=>({label:item.name,value:item.id}))]}/>
          </section>
          <label className="prisma-sound-setting">
            <span><strong>Sonidos de interfaz</strong><small>{television?"Navegación con el mando, mensajes e invitaciones.":"Toques, mensajes e invitaciones."}</small></span>
            <input type="checkbox" checked={soundEffects} onChange={event=>{
              const enabled=event.currentTarget.checked;
              setSoundEffects(enabled);
              localStorage.setItem("prisma:sound-effects",enabled?"on":"off");
            }}/>
          </label>
          {!web&&<LumaDiscordSetting/>}
          <div className="prisma-settings-links">
            <button className="secondary" onClick={openCastReceiver}><Cast size={17}/> Recibir en esta pantalla</button>
            <button className="secondary" onClick={()=>setSetupGuide(true)}><Link2 size={16}/> Asistente de configuración</button>
            <button className="secondary" onClick={()=>setPanel("library")}><FolderOpen size={16}/> Mi biblioteca</button>
            <button className="secondary" onClick={()=>setPanel("references")}><ArrowUpRight size={16}/> Referencias</button>
          </div>
          {television?<details className="settings-add-source tv-settings-status">
            <summary>Estado de Luma y novedades</summary>
            <LumaReleaseSetting release={releaseNotice.release} show={showReleaseNotice} update={lumaUpdate}/>
            <div className="tv-system-status">
              <span>{status?.tmdb?"TMDB conectado":"Cinemeta · Sin cuenta"}</span>
              <span>{providers.filter(p=>p.enabled).length} fuentes activas</span>
            </div>
            <button type="button" className="secondary" onClick={renewMetadata}><RefreshCw size={16}/> Renovar metadatos</button>
            <button type="button" className="secondary" onClick={()=>tvDiagnostic("show")}>Diagnóstico de TV</button>
          </details>:<>
          <h3>Estado de Luma</h3>
          <div className="settings-summary">
            <div>
              <Layers3 />
              <strong>Catálogo</strong>
              <span>
                {status?.tmdb ? "TMDB conectado" : "Cinemeta · Sin cuenta"}
                {status?.tvdbConfigured&&<> · <a href="https://thetvdb.com/" target="_blank" rel="noreferrer">TheTVDB</a></>}
              </span>
            </div>
            <div>
              <MonitorPlay />
              <strong>Reproductor</strong>
              <span>HTTP · HLS · DASH</span>
            </div>
            <div>
              <Link2 />
              <strong>Fuentes</strong>
              <span>{providers.filter((p) => p.enabled).length} activas</span>
            </div>
          </div>
          <p className="muted">
            Credenciales guardadas en este equipo. Disponibilidad:
            México. Los metadatos se renuevan al consultarlos tras 6 horas;
            puedes forzar su renovación.
          </p>
          <button className="secondary" onClick={renewMetadata}>
            <RefreshCw size={16} /> Renovar metadatos
          </button>
          </>}
          </section>
          <section className="settings-section" id="settings-languages" hidden={settingsTab!=="languages"}>
            <TrackSettingsForm key={profile} profile={profile}/>
          </section>
          <section className="settings-section" id="settings-library" hidden={settingsTab!=="library"}>
            <LumaLibrarySetting progress={progress} web={web}/>
          </section>
          <section className="settings-section" id="settings-sources" hidden={settingsTab!=="sources"}>
          <div className="settings-sources-header"><h3>Conectores</h3>
            <label className="settings-filter"><Search size={16}/><input type="search" aria-label="Filtrar conectores" placeholder="Filtrar conectores" value={sourceFilter} onChange={event=>setSourceFilter(event.currentTarget.value)}/></label>
          </div>
          {web&&<p className="web-capabilities">Pega el enlace de Stremio de tu proveedor. Luma consulta los complementos activos al buscar fuentes. La reproducción web necesita enlaces directos HTTPS.</p>}
          <p className="muted">Ajusta la prioridad de cada fuente. Un número mayor favorece las fuentes comparables con buena respuesta.</p>
          {nuve&&<div className="tv-nuve-setting">
            <div><strong>Nuve+</strong><small>{nuve.enabled&&nuve.url?"Activo":nuve.url?"En pausa":"Sin conectar"}</small></div>
            <button type="button" className="secondary" onClick={()=>{
              setConnectorError("");
              setConnectorEditor(nuve);
            }}><Link2 size={17}/> {nuve.url?"Editar Nuve+":"Conectar Nuve+"}</button>
          </div>}
          <div className="prisma-settings-links">
            {providers.filter(provider=>provider.builtin&&["Nuve Debrid","Nuve Deluxe · TV","Nuve AIO","Primer Latino","TorBox · AIOStreams","AIOStreams"].includes(provider.name)).map(provider=>
              <button type="button" className="secondary" key={provider.id} onClick={()=>{
                setConnectorError("");
                setConnectorEditor(provider);
              }}><Link2 size={17}/> {(provider.url?"Editar ":"Conectar ")+(provider.name.startsWith("TorBox")?"TorBox":provider.name)}</button>)}
          </div>
          {addonGroups.map(({platform,rows,active})=><details key={platform} className="settings-add-source settings-addon-group" open={web||undefined}>
            <summary><span>Complementos {platform==="nuvio"?"Nuvio":"Stremio"}</span><small>{active} {active===1?"activo":"activos"}</small></summary>
            <div className="settings-addon-body">
              <AddonInstall platform={platform} install={installAddon}/>
              {renderProviderList(rows)}
              {renderAddonCatalogs(rows)}
              {platform==="nuvio"&&!providers.some(p=>p.kind==="nuvio-plugin")&&<NuvioRepositories install={installAddon}/>}
            </div>
          </details>)}
          {renderProviderList(visibleProviders.filter(p=>p.kind!=="stremio"&&p.kind!=="nuvio-plugin"))}
          <details className="settings-add-source">
          <summary>Añadir un conector</summary>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              try {
                await api("provider", {
                  id: crypto.randomUUID(),
                  name: f.get("name"),
                  kind: f.get("kind"),
                  url: f.get("url"),
                  priority: Number(f.get("priority")),
                  enabled: true,
                  mediaKey: f.get("key") || undefined,
                });
                await loadState();
                notify("Conector guardado");
                form.reset();
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            <div className="form-row">
              <label>
                Nombre
                <input
                  name="name"
                  required
                  maxLength={80}
                  placeholder="Mi servidor"
                />
              </label>
              <label>
                Tipo
                <select name="kind">
                  <option value="direct">HTTP / HTTPS directo</option>
                  {!web&&<option value="prowlarr">Prowlarr · servidor propio</option>}
                  {!web&&<option value="catalog-http">Catálogo HTTP autorizado</option>}
                  {!web&&<option value="realdebrid">Real-Debrid · enlace</option>}
                  {!web&&<option value="alldebrid">AllDebrid · enlace</option>}
                </select>
              </label>
            </div>
            <label>
              URL del video, catálogo o servidor
              <input
                name="url"
                type="url"
                required
                placeholder="https://mi-proveedor/manifest.json"
              />
            </label>
            <div className="form-row">
              <label>
                Clave del título
                <input
                  name="key"
                  defaultValue={playKey || (selected ? mediaKey(selected) : "")}
                  placeholder="movie:123 o tv:123:1:1"
                />
              </label>
              <label>
                Prioridad
                <select name="priority" defaultValue="5">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted">
              Los conectores de Debrid usan la clave del servicio guardada en este equipo.
            </p>
            <button className="primary">
              <Plus size={18} /> Guardar conector
            </button>
          </form>
          </details>
          </section>
          </div>
        </Modal>
      )}
      {setupGuide&&<Modal title="¡Bienvenido a Luma!" className="prisma-setup-modal" close={()=>setSetupGuide(false)}>
        <SetupGuide providers={providers} onClose={()=>setSetupGuide(false)} onConfigure={item=>{
          setConnectorError("");setConnectorEditor(item);
        }}/>
      </Modal>}
      {(panel === "settings" || setupGuide) && connectorEditor && (
        <Modal key={connectorEditor.id} title={`Configurar ${connectorEditor.name}`} className={television?"tv-connector-modal":undefined}
          busy={connectorSaving} close={()=>setConnectorEditor(null)}>
          <form className="form connector-editor" onSubmit={async event=>{
            event.preventDefault();
            if(connectorSaving)return;
            const form=new FormData(event.currentTarget);
            setConnectorSaving(true);
            setConnectorError("");
            try {
              await api("provider-url",{id:connectorEditor.id,url:String(form.get("manifest")??"")});
              await loadState();
              setConnectorEditor(null);
              notify("Complemento guardado y activado.");
            } catch(error) {
              setConnectorError((error as Error).message);
            } finally {
              setConnectorSaving(false);
            }
          }}>
            {connectorEditor.name==="AIOStreams"&&<p className="muted">Vincula TorBox, Real-Debrid o AllDebrid en tu instancia de AIOStreams. Copia el enlace de Stremio generado y pégalo aquí.</p>}
            {television&&connectorEditor.id===nuve?.id?
              <p className="muted">Desde tu teléfono o PC, inicia sesión en nuvehub.app y copia tu enlace personal de Nuve+. Puedes escribirlo con el teclado del mando.</p>:
              <>
                {connectorEditor.setupNote&&<p className="muted">{connectorEditor.setupNote}</p>}
                {connectorEditor.configureUrl&&<a href={connectorEditor.configureUrl} target="_blank" rel="noopener noreferrer">Abrir configuración del servicio <ArrowUpRight size={15}/></a>}
              </>}
            <label>
              Enlace del complemento
              <input name="manifest" type={television&&connectorEditor.id===nuve?.id?"text":"password"} placeholder="https://…/manifest.json"
                data-tv-initial={television?"":undefined} autoComplete="off" spellCheck={false} required maxLength={3000}/>
            </label>
            {connectorError && <p role="alert">{connectorError}</p>}
            <button className="primary" disabled={connectorSaving}>
              {connectorSaving ? "Verificando…" : "Verificar y activar"}
            </button>
          </form>
        </Modal>
      )}
      {panel==="party"&&<Modal title="Ver juntos" className="social-modal" close={()=>setPanel(null)}>
        <WatchPartyPanel profile={profile} parties={parties} request={partyRequest} play={playParty} sync={partySync}
          changeEpisode={async room=>{
            await open(room.media);
            const [, , roomSeason]=room.playKey.split(":");
            setSeason(Number(roomSeason));
            setPartyDraft(mediaKey(room.media));
            setPanel(null);
          }}
          browse={()=>{navigateHome("home");setPanel(null);}}
          />
      </Modal>}
      {(panel==="groups"||panel==="inbox")&&<Modal title={panel==="inbox"?"Notificaciones":"Grupos"} className="social-modal" close={()=>{setShareEpisode(undefined);setPanel(null);}}>
        {groupInbox?.error&&<p className="family-feedback" role="status">No se pudo actualizar la bandeja. {groupInbox.error}</p>}
        {panel==="inbox"&&roomInvites.map(room=><article className="luma-room-invitation" key={room.host}>
          <span><strong>{room.media.title}</strong><small>{room.hostName} te invitó a su sala</small></span>
          <button onClick={()=>void partyRequest("party-accept",{person:room.host}).then(()=>playParty(room)).catch(error=>notify(error.message))}>Entrar</button>
          <button onClick={()=>void partyRequest("party-dismiss",{person:room.host}).catch(error=>notify(error.message))}>Descartar</button>
        </article>)}
        <LumaGroups key={profile+panel} profile={profile} inbox={panel==="inbox"} initial={groupInbox?.groups} episode={panel==="groups"?shareEpisode:undefined}
          openEpisode={async entry=>{
            const [,id,season,episode]=entry.key.split(":");
            try{
              const media:Media=await api(`detail/tv/${Number(id)}`);
              setShareEpisode(undefined);setPanel(null);
              await resolve(media,Number(season),Number(episode));
            }catch(error){notify((error as Error).message);}
          }}/>
      </Modal>}
      {panel === "references" && (
        <Modal
          title="Referencias del estudio"
          close={() => setPanel(null)}
          wide
        >
          <p className="muted">
            Estas experiencias estudian patrones de navegación y composición. No
            son copias verificadas píxel a píxel de las versiones actuales.
          </p>
          <h3>Marcas de reproducción</h3>
          <p className="muted">
            <a href="https://theintrodb.org/" target="_blank" rel="noreferrer">TheIntroDB</a>
            {" · "}<a href="https://skipdb.tv/license" target="_blank" rel="noreferrer">SkipDB (ODbL)</a>
            {" · "}<a href="https://github.com/aniskip/aniskip-api" target="_blank" rel="noreferrer">AniSkip</a>
            {" · "}<a href="https://github.com/jonbarrow/open-anime-timestamps" target="_blank" rel="noreferrer">Open Anime Timestamps</a>
            {" · "}<a href="https://chaptersdb.com/api" target="_blank" rel="noreferrer">ChaptersDB</a>
            {" · "}<a href="https://github.com/cplieger/animap" target="_blank" rel="noreferrer">animap (ODbL)</a>
          </p>
          <p className="muted"><a href="https://api.introdb.app/open-data/" target="_blank" rel="noreferrer">Contains data from IntroDB (introdb.app), available under the ODbL.</a></p>
          <div className="reference-grid">
            {[
              ["Netflix", "ayushiee/nextflix", "Referencia seleccionada"],
              ["Disney+", "mkwiecien00/disney-plus-clone", "Referencia seleccionada"],
              [
                "Prime Video",
                "NikhilManglik/Prime-Video-Clone",
                "Referencia seleccionada",
              ],
              [
                "HBO Max",
                "thiagomarqs/react-hbo-max-clone",
                "Solo referencia; sin licencia verificada",
              ],
              [
                "Paramount+",
                "allaangomes88-hash/paramount-clone",
                "Solo referencia; sin licencia verificada",
              ],
            ].map(([name, repo, license]) => (
              <a
                key={name}
                href={`https://github.com/${repo}`}
                target="_blank"
                rel="noreferrer"
              >
                <h3>
                  {name}
                  <ArrowUpRight size={18} />
                </h3>
                <span>{repo}</span>
                <small>{license}</small>
              </a>
            ))}
          </div>
          <h3>Referencia visual: clon abierto de Disney+</h3>
          <img
            className="reference-image"
            src="/references/disney-reference.png"
            alt="Captura de referencia de mkwiecien00/disney-plus-clone"
          />
          <p className="muted">
            Captura del repositorio seleccionado; no representa necesariamente la interfaz
            actual de Disney+. Consulta los informes entregados para procedencia
            y límites del análisis de Xuper.
          </p>
        </Modal>
      )}
      {selected && details && !playing && (
        <Modal
          key={mediaKey(selected)}
          theme={detailTheme}
          title={details.title}
          openingRect={detailOpening.current}
          close={() => {
            detailVersion.current++;
            clearTimeout(episodeIntent.current);
            setSelected(null);
            setDetails(null);
          }}
          wide
        >
          <div
            className={`detail detail-${detailTheme}`}
          >
            <div className="detail-art">
              <Artwork src={details.backdrop||details.poster} eager />
              {!television&&!compactWeb&&<DetailPreview media={details}/>}
              <div className="detail-art-shade"/>
              <h2>{detailTheme==="prisma"?<CoverTitle key={mediaKey(details)} media={details} enabled/>:details.title}</h2>
            </div>
            <div className="detail-body">
              <div className="detail-meta">
                {details.year}{" "}
                <span>{details.type === "tv" ? "Serie" : "Película"}</span>
                {Number.isFinite(details.rating)&&<span>★ {details.rating.toFixed(1)}</span>}
              </div>
              <p>{details.overview}</p>
              {(details.metadataSource==="tvdb"||episodes.some(episode=>episode.metadataSource==="tvdb"))&&
                <small className="tvdb-credit">Metadatos de <a href="https://thetvdb.com/" target="_blank" rel="noreferrer">TheTVDB</a></small>}
              <div className="detail-actions">
                <button
                  className="primary detail-play"
                  data-tv-initial={television?"":undefined}
                  disabled={busy}
                  onClick={() => void playDetail(details)}
                >
                  <Play size={19} fill={television?"currentColor":"none"}/>{" "}
                  {detailProgress(details) ? "Continuar viendo" : "Reproducir"}
                </button>
                <button className="secondary" onClick={() => save(selected)}>
                  {saved.has(mediaKey(selected)) ? (
                    <Check size={18} />
                  ) : (
                    <Plus size={18} />
                  )}{" "}
                  Mi lista
                </button>
                {ownCloudProfile&&<button className="secondary" disabled={busy||creatingParty}
                  aria-pressed={details.type==="tv"?partyDraft===mediaKey(details):undefined}
                  onClick={()=>{
                    if(details.type==="movie"){void makeParty(details);return;}
                    if(partyDraft===mediaKey(details)){setPartyDraft(undefined);return;}
                    setPartyDraft(mediaKey(details));
                    requestAnimationFrame(()=>{
                      const episodes=document.getElementById("party-episode-picker");
                      const dialog=episodes?.closest("dialog");
                      if(!episodes||!dialog)return;
                      const section=episodes.getBoundingClientRect(),viewport=dialog.getBoundingClientRect();
                      if(section.top>=viewport.top&&section.top<viewport.bottom-100)return;
                      dialog.scrollTo({top:dialog.scrollTop+section.top-viewport.top-72,
                        behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
                    });
                  }}>
                  <UsersRound size={17}/> Ver juntos
                </button>}
              </div>
              {(details.cast?.length || details.directors?.length) ? <details className="detail-credits"><summary>Reparto y equipo</summary>{details.cast?.length ? <p><strong>Reparto:</strong> {details.cast.join(", ")}</p> : null}{details.directors?.length ? <p><strong>Dirección:</strong> {details.directors.join(", ")}</p> : null}</details> : null}
              {details.type === "tv" && (
                <div className="episodes" id="party-episode-picker">
                  <div>
                    <h3>{partyDraft===mediaKey(details)?"Elige un episodio para la sala":"Episodios"}</h3>
                    <MenuSelect variant="season" label="Temporada" value={season} onChange={value=>setSeason(Number(value))}
                      options={(details.seasons?.length?details.seasons:[{season_number:1,name:"Temporada 1"}])
                        .map(item=>({value:item.season_number,label:item.name||`Temporada ${item.season_number}`}))}/>
                  </div>
                  {episodeWindowStart>0&&<button type="button" className="episode-window-control"
                    onClick={()=>setEpisodeWindowStart(Math.max(0,episodeWindowStart-40))}>Mostrar episodios anteriores</button>}
                  {episodes.slice(episodeWindowStart,episodeWindowStart+40).map((ep) => {
                    const aired=episodeHasAired(ep);
                    const inPartyPicker=partyDraft===mediaKey(details);
                    const record=progress.find(p=>p.key===mediaKey(details,ep.season_number,ep.episode_number));
                    const watched=!!record&&isFinished(record,"tv");
                    return (
                    <div className="social-episode-row" key={ep.id}>
                    <button
                      className="episode"
                      key={ep.id}
                      disabled={creatingParty||!aired}
                      onPointerEnter={()=>planEpisodeSearch(details,ep)}
                      onPointerLeave={()=>clearTimeout(episodeIntent.current)}
                      onFocus={()=>planEpisodeSearch(details,ep)}
                      onBlur={()=>clearTimeout(episodeIntent.current)}
                      onClick={() => {
                        clearTimeout(episodeIntent.current);
                        if(partyDraft===mediaKey(details))void makeParty(details,ep);
                        else void resolve(details, season, ep.episode_number);
                      }}
                    >
                      <span>{ep.episode_number}{!aired&&<small> · {ep.air_date}</small>}</span>
                      <Artwork
                        src={episodeImage(ep)}
                      />
                      <div>
                        <strong>{ep.name}</strong>
                        <p>{ep.overview}</p>
                        {record&&!watched&&<span className="episode-progress">{`Continuar en ${clockTime(record.seconds)} / ${clockTime(record.duration)}`}<progress max={record.duration} value={record.seconds} aria-label={`Progreso del episodio ${ep.episode_number}`}/></span>}
                      </div>
                      {partyDraft===mediaKey(details)?<UsersRound size={18}/>:<Play size={18}/>}
                    </button>
                    {aired&&!inPartyPicker&&<button type="button" className="episode-watched" aria-disabled={watched} data-tv-retain-focus
                      aria-label={watched?`Episodio ${ep.episode_number} visto`:`Marcar episodio ${ep.episode_number} como visto`}
                      title={watched?"Visto":"Marcar como visto"} onClick={()=>void markEpisodeWatched(details,ep,record)}>
                      {watched?<CheckCircle2 size={18}/>:<Check size={17}/>}
                    </button>}
                    {ownCloudProfile&&aired&&!inPartyPicker&&
                      <button type="button" className="episode-share-group" title="Compartir episodio"
                        aria-label={`Compartir episodio ${ep.episode_number} en un grupo`}
                        onClick={()=>{
                          setShareEpisode({key:mediaKey(details,ep.season_number,ep.episode_number),
                          title:details.title.slice(0,160),name:(ep.name||`Episodio ${ep.episode_number}`).slice(0,160)});
                          setSelected(null);setDetails(null);setPanel("groups");
                        }}><Send size={16} aria-hidden="true"/></button>}
                    </div>
                  );})}
                  {episodeWindowStart+40<episodes.length&&<button type="button" className="episode-window-control"
                    onClick={()=>setEpisodeWindowStart(Math.min(Math.max(0,episodes.length-40),episodeWindowStart+40))}>
                    Mostrar siguientes episodios · {episodes.length-episodeWindowStart-40} restantes
                  </button>}
                  {episodesLoading&&<p role="status" className="muted">Cargando episodios…</p>}
                  {episodeError&&!episodesLoading&&<p role="alert" className="muted">{episodeError}</p>}
                  {!episodes.length && !episodesLoading && !episodeError && (
                    <p className="muted">
                      No hay episodios disponibles para esta temporada.
                    </p>
                  )}
                </div>
              )}
              {sourceErrors.length > 0 && (
                <div className="source-empty">
                  {sourceErrors.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                  <code>{playKey || mediaKey(details)}</code>
                  <button
                    className="secondary"
                    onClick={() => {
                      setSelected(null);
                      setSettingsTab("sources");
                      setPanel("settings");
                    }}
                  >
                    <Link2 size={17} /> Configurar fuentes
                  </button>
                </div>
              )}
              <small className="muted">
                Clave de catálogo: {mediaKey(details)} · Los metadatos no
                incluyen derechos de reproducción.
              </small>
            </div>
          </div>
        </Modal>
      )}
      {openingPlayback&&!playing&&<PlaybackPending onCancel={()=>{
        resolveVersion.current++;
        resolveSearch.current?.abort();
        setOpeningPlayback(null);
      }}/>}
      {playing && (
        <Suspense fallback={<PlaybackPending onCancel={()=>setPlaying(null)}/>}>
        <Player
          key={playing.key}
          media={playing.media}
          party={activeParty?.playKey===playing.key?{
            room:activeParty,hosting:activeParty.host===profile,
            publish:async clock=>{await getParties(profile,"party-state",{playKey:playing.key,...clock,seconds:Math.max(0,Number(clock.seconds.toFixed(3)))});},
          }:undefined}
          onSelectEpisode={playing.media.type==="tv"&&activeParty?.playKey!==playing.key?
            episode=>resolve(playing.media,episode.season_number,episode.episode_number,false,undefined,episode):undefined}
          onCast={!activeParty&&castPlayback(playing.media,playing.key,0)?openCastSender:undefined}
          preferredSourceId={playing.preferredSourceId}
          sourcesPending={playing.sourcesPending}
          sourceDiagnostics={web&&playKey===playing.key?sourceErrors:undefined}
          nuvioProviders={providers.filter(provider=>provider.kind==="nuvio-plugin"&&provider.enabled).map(provider=>provider.name)}
          nextEpisode={next&&nextKey&&activeParty?.playKey!==playing.key?{
            episode:next,loadSources:loadNextSources,
            markPrepared:sourceId=>{
              if(preparedEpisode.current?.key===nextKey)preparedEpisode.current.preferredSourceId=sourceId;
            },
            play:()=>resolve(playing.media,next.season_number,next.episode_number),
          }:undefined}
          sources={playing.sources}
          profile={profile}
          episodeProgress={playing.media.type==="tv"?progress.filter(record=>
            mediaKey(record.media)===mediaKey(playing.media)):undefined}
          playKey={playing.key}
          resume={(()=>{if(activeParty?.playKey===playing.key)return Math.max(0,activeParty.seconds);
            if(playing.startAt!==undefined)return playing.startAt;if(playing.restart)return 0;const record=progress.find(p=>p.key===playing.key);return record && !isFinished(record,playing.media.type) ? record.seconds : 0;})()}
          onProgress={(record)=>setProgress(prev=>[record,...prev.filter(p=>p.key!==record.key)])}
          onClose={() => {
            resolveVersion.current++;
            resolveSearch.current?.abort();
            preparedEpisode.current?.abort.abort();
            preparedEpisode.current=null;
            if(activeParty?.host===profile&&activeParty.playKey===playing.key){
              const seconds=progress.find(p=>p.key===playing.key)?.seconds??activeParty.seconds;
              void getParties(profile,"party-state",{playKey:playing.key,paused:true,seconds:Number(seconds.toFixed(3))}).catch(()=>{});
            }
            setWatchingParty(undefined);
            setPlaying(null);
          }}
        />
        </Suspense>
      )}
      {castDialog?.profile===profile&&<Modal title={castDialog.sender?"Transmitir a Luma":"Recibir en esta pantalla"} close={()=>setCastDialog(undefined)} className="luma-cast-modal">
        {ownCloudProfile?<CastPanel profile={profile} receiver={castDialog.sender} onReceive={incoming=>{void receiveCast(incoming).catch(error=>notify((error as Error).message));}}/>:
          <div className="luma-cast-panel"><p>Abre el mismo perfil sincronizado en el celular y en la TV.</p>
            <button type="button" className="primary" onClick={()=>{setCastDialog(undefined);setPanel("profiles");}}>Abrir perfiles</button></div>}
      </Modal>}
    </>
  );
}






function tvDiagnostic(detail:string){
  window.dispatchEvent(new CustomEvent("luma:tv-diagnostic",{detail}));
}

