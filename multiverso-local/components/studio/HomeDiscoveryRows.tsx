import {lazy,Suspense,useMemo,useState,type ReactNode} from "react";
import {recommendationSignals} from "@/lib/luma/taste-ranking";
import {seedFeed} from "@/lib/luma/mexican-recommendations";
import {homeDiscoveryCategories,type HomeDiscoveryCategory} from "@/lib/home-discovery";
import {curatedHome} from "@/lib/luma/catalog-programs";
import {shelfKeys} from "@/lib/luma/shelf-previews";
import type {Media,Progress,WatchNote} from "@/lib/types";
import {DiscoveryShelves,type DiscoveryShelf} from "../PrismaCatalog";
import RecommendationShelves from "../RecommendationShelves";

const MexicanDiscovery=lazy(()=>import("../MexicanDiscovery"));
const tvHighlights=homeDiscoveryCategories.filter(category=>["top-100-movies","top-100-shows","seasonal","true-stories","anime","kdrama"].includes(category.id));
type Props={
  profile:string;television:boolean;ready:boolean;personalized:boolean;suspended?:boolean;
  progress:Progress[];notes:WatchNote[];watchlist:Media[];
  discovery:Record<Media["type"],{items:Media[]}>;continuing:Progress[];
  leadingRows?:ReactNode;
  onOpen:(media:Media)=>void;
  onBrowse:(category:HomeDiscoveryCategory,shelf:DiscoveryShelf)=>void;
};

export default function HomeDiscoveryRows({profile,television,ready,personalized,suspended,progress,notes,watchlist,discovery,continuing,leadingRows,onOpen,onBrowse}:Props){
  const [recommendations,setRecommendations]=useState<Media[]>([]);
  const [orderedCategories]=useState(()=>{
    const preferred=recommendationSignals(progress,notes,watchlist).positive.slice(0,5).map(({media})=>seedFeed(media));
    const base=television?tvHighlights:homeDiscoveryCategories;
    const prioritized=preferred.flatMap(feed=>homeDiscoveryCategories.filter(category=>category.type===feed.type&&category.facet===feed.facet));
    return [...new Map([...prioritized,...base].map(category=>[category.id,category])).values()];
  });
  const featuredFeeds=useMemo(()=>new Set(orderedCategories.map(category=>category.type+":"+category.facet)),[orderedCategories]);
  const [collections,setCollections]=useState<Media[]>([]);
  const [collectionsDone,setCollectionsDone]=useState(false);
  const reservedSignature=JSON.stringify([...shelfKeys([
    ...continuing.map(record=>record.media),
    ...discovery.movie.items.filter(curatedHome).slice(0,12),
    ...discovery.tv.items.filter(curatedHome).slice(0,12),
  ])].sort());
  const reserved=useMemo(()=>new Set<string>(JSON.parse(reservedSignature)),[reservedSignature]);
  const curated=useMemo(()=>new Set([...reserved,...shelfKeys(recommendations)]),[reserved,recommendations]);
  const tvReserved=useMemo(()=>new Set([...curated,...shelfKeys(collections)]),[curated,collections]);
  return <>
    {personalized&&<RecommendationShelves profile={profile} progress={progress} notes={notes} watchlist={watchlist}
      excluded={reserved} suspended={suspended} onPreview={setRecommendations} onOpen={onOpen}/>}
    {leadingRows}
    {ready&&<DiscoveryShelves categories={orderedCategories} reserved={curated} onPreview={setCollections} onComplete={setCollectionsDone}
      onOpen={onOpen} onBrowse={onBrowse}/>}
    {ready&&collectionsDone&&<Suspense fallback={null}><MexicanDiscovery reserved={tvReserved} featuredFeeds={featuredFeeds}
      onOpen={onOpen} onBrowse={category=>onBrowse(category,{items:[],page:0,totalPages:1})}/></Suspense>}
  </>;
}
