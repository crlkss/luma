import {lazy,Suspense,useMemo,useState} from "react";
import {homeDiscoveryCategories,type HomeDiscoveryCategory} from "@/lib/home-discovery";
import {curatedHome} from "@/lib/luma/catalog-programs";
import {shelfKeys} from "@/lib/luma/shelf-previews";
import type {Media,Progress,WatchNote} from "@/lib/types";
import {DiscoveryShelves,type DiscoveryShelf} from "../PrismaCatalog";
import RecommendationShelves from "../RecommendationShelves";

const MexicanDiscovery=lazy(()=>import("../MexicanDiscovery"));
const tvHighlights=homeDiscoveryCategories.filter(category=>["top-100-movies","top-100-shows","seasonal","true-stories","anime","kdrama"].includes(category.id));
const tvFeaturedFeeds=new Set(tvHighlights.map(category=>category.type+":"+category.facet));
type Props={
  television:boolean;ready:boolean;personalized:boolean;
  progress:Progress[];notes:WatchNote[];watchlist:Media[];
  discovery:Record<Media["type"],{items:Media[]}>;continuing:Progress[];
  onOpen:(media:Media)=>void;
  onBrowse:(category:HomeDiscoveryCategory,shelf:DiscoveryShelf)=>void;
};

export default function HomeDiscoveryRows({television,ready,personalized,progress,notes,watchlist,discovery,continuing,onOpen,onBrowse}:Props){
  const [recommendations,setRecommendations]=useState<Media[]>([]);
  const [collections,setCollections]=useState<Media[]>([]);
  const reserved=useMemo(()=>shelfKeys([
    ...continuing.map(record=>record.media),
    ...discovery.movie.items.filter(curatedHome).slice(0,12),
    ...discovery.tv.items.filter(curatedHome).slice(0,12),
  ]),[continuing,discovery]);
  const curated=useMemo(()=>new Set([...reserved,...shelfKeys(recommendations)]),[reserved,recommendations]);
  const tvReserved=useMemo(()=>new Set([...curated,...shelfKeys(collections)]),[curated,collections]);
  return <>
    {personalized&&<RecommendationShelves progress={progress} notes={notes} watchlist={watchlist}
      excluded={reserved} onPreview={setRecommendations} onOpen={onOpen}/>}
    {ready&&<DiscoveryShelves categories={television?tvHighlights:undefined} reserved={curated} onPreview={setCollections}
      onOpen={onOpen} onBrowse={onBrowse}/>}
    {television&&ready&&<Suspense fallback={null}><MexicanDiscovery reserved={tvReserved} featuredFeeds={tvFeaturedFeeds}
      onOpen={onOpen} onBrowse={category=>onBrowse(category,{items:[],page:0,totalPages:1})}/></Suspense>}
  </>;
}
