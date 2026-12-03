function episodeRanges(name){
  const pattern=/(?:^|[^a-z0-9])(?:[st](\d{1,2})[ ._-]*e(?:p)?[ ._-]*(\d{1,4})|(\d{1,2})x(\d{1,4}))(?!\d)(?:(?:[ ._]*(?:[-–—~]|\b(?:al|to|through|hasta)\b)[ ._]*(?:[st](\d{1,2})[ ._-]*e|(\d{1,2})x|e)?(\d{1,4})(?![a-z0-9]))|e(\d{1,4})(?![a-z0-9]))?/gi;
  return [...name.matchAll(pattern)].map(([,s,e,xs,xe,endSeason,endCross,end,combined])=>{
    const season=Number(s??xs), episode=Number(e??xe);
    return {season,episode,endSeason:Number(endSeason??endCross??season),endEpisode:Number(end??combined??episode)};
  });
}

function seasonRanges(name){
  const pattern=/(?:^|[^\p{L}\d])(?:(?:temporadas?|seasons?|[st])[ ._-]*(\d{1,2})|(\d{1,2})(?:[. ]*(?:[ªº°a]|st|nd|rd|th))?[ ._-]+(?:temporada|season))(?![\p{L}\d])(?:(?:[ ._]*(?:[-–—~&+]|\b(?:al|to|y|and|a)\b)[ ._]*(?:(?:temporada|season)[ ._-]*|[st])?)(\d{1,2})(?![\p{L}\d]))?/giu;
  return [...name.matchAll(pattern)].map(([,forward,reverse,end])=>[Number(forward??reverse),Number(end??forward??reverse)]);
}

const completeSeries=/\b(?:(?:serie|series|colecci[oó]n)[ ._-]+complet[ao]s?|complete[ ._-]+(?:tv[ ._-]+)?series|all[ ._-]+seasons|todas[ ._-]+las[ ._-]+temporadas|full[ ._-]+series|series[ ._-]+complete)\b/i;

// Legacy aliases supplement catalogue names when the metadata endpoint is unavailable.
const catalogueAliases={
  37854:{strict:false,unrelated:/\bone pace\b/,arcs:[]},
  60572:{
    strict:true,
    unrelated:/\b(?:pokemon (?:horizons|horizontes|origins|origenes|chronicles|cronicas|generations|generaciones)|(?:the )?arceus chronicles)\b/,
    arcs:[
      [1,1,/\b(?:indigo league|liga indigo)\b/],
      [14,16,/\b(?:black and white|blanco y negro|unova|teselia)\b/],
      [17,19,/\b(?:xy kalos quest|xyz|xy)\b/],
      [20,22,/\b(?:alola|sun (?:and )?moon|sol y luna|ultra legends|ultraleyendas|ultra adventures|ultraaventuras)\b/],
      [23,25,/\b(?:pokemon (?:journeys|viajes)|ultimate journeys|master journeys)\b/],
    ],
  },
};

function requiresEpisodeProof(source,mediaId){
  return source.episodePack===true||!!source.episodeNumbering?.absolute||!!catalogueAliases[mediaId]?.strict;
}

function conflictsWithSeries(name,mediaId,season){
  if(!Number.isInteger(season))return false;
  const rule=catalogueAliases[mediaId];
  if(!rule)return false;
  const text=normalizeTitle(name);
  return rule.unrelated.test(text)||rule.arcs.some(([first,last,pattern])=>pattern.test(text)&&(season<first||season>last));
}

function normalizeTitle(value){
  return String(value||"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/&/g," and ")
    .replace(/[^\p{L}\p{N}]+/gu," ").trim();
}

function absoluteRange(name,numbering){
  if(!numbering?.absolute)return null;
  const stem=name.split(/[/\\]/).at(-1).replace(/\.(?:mkv|mp4|avi|webm|ts|mov|m4v)$/i,"")
    .replace(/^(?:\s*\[[^\]]+\]\s*)+/,"")
    .replace(/[._]/g," ");
  const match=stem.match(/(?:^\s*|\s+-\s*|\[|\be(?=\d{3,4}\b)|\b(?:episodes?|episodios?|eps?)[ ._-]+)(\d{1,4})(?:v\d+)?(?:\s*(?:[-–—~]|\b(?:al|to|hasta)\b)\s*(\d{1,4})(?:v\d+)?)?(?=$|[\s\]._(])/i)
    ||stem.match(/\s+(\d{1,4})(?:v\d+)?(?:[-–—~](\d{1,4}))?(?=$|\s+(?:\d{3,4}p\b|\[|\())/i);
  if(!match)return null;
  const first=Number(match[1]),last=Number(match[2]??match[1]);
  if(first<1||last<first)return null;
  if(!match[2]&&first>=1900&&first<=2099)return null;
  const title=normalizeTitle(stem.slice(0,match.index||0));
  if(title&&!numbering.titles.some(alias=>` ${title} `.includes(` ${normalizeTitle(alias)} `)))return null;
  return [first,last];
}

function arcSeasons(title,numbering){
  const text=` ${normalizeTitle(title)} `;
  const matches=(numbering?.arcs||[]).filter(({name})=>normalizeTitle(name).length>=3&&text.includes(` ${normalizeTitle(name)} `));
  if(!matches.length)return [];
  const length=Math.max(...matches.map(({name})=>normalizeTitle(name).length));
  return matches.filter(({name})=>normalizeTitle(name).length===length).map(({season})=>season);
}

function compatibleRelease(title,season,episode,numbering){
  return releaseMatch(title,season,episode,numbering)===true;
}

function matchesEpisodeFile(title,season,episode,numbering){
  const raw=String(title||"");
  const name=raw.split(/[/\\]/).at(-1);
  const absolute=absoluteRange(name,numbering);
  if(absolute&&absolute[0]===numbering.absolute&&absolute[1]===numbering.absolute)return true;
  const arcs=arcSeasons(raw,numbering);
  if(arcs.length&&!arcs.includes(season))return false;
  const ranges=episodeRanges(name);
  if(ranges.length)return ranges.some(range=>coversEpisode(range,season,episode,numbering));
  return false;
}

function releaseMatch(title,season,episode,numbering){
  const arcs=arcSeasons(title,numbering);
  if(arcs.length&&!arcs.includes(season))return false;
  const ranges=episodeRanges(title);
  if(ranges.length)return ranges.some(range=>coversEpisode(range,season,episode,numbering));
  const absolute=absoluteRange(title,numbering);
  if(absolute)return absolute[0]<=numbering.absolute&&numbering.absolute<=absolute[1];
  const seasons=seasonRanges(title);
  if(seasons.length)return seasons.some(([start,end])=>start<=season&&season<=end);
  if(arcs.length||completeSeries.test(title))return true;
  return null;
}

function explicitlyWrongEpisode(title,season,episode,numbering){
  return releaseMatch(title,season,episode,numbering)===false;
}

function covers(range,season,episode){
  return season>=range.season&&season<=range.endSeason&&
    (season!==range.season||episode>=range.episode)&&(season!==range.endSeason||episode<=range.endEpisode);
}

function coversEpisode(range,season,episode,numbering){
  return covers(range,season,episode)||
    numbering?.ordinal!==undefined&&covers(range,season,numbering.ordinal)||
    (season>1&&numbering?.absolute>=100&&range.season===1&&range.endSeason===1&&
      range.episode>=100&&covers(range,1,numbering.absolute));
}

function singleSeason(name){
  const seasons=seasonRanges(name);
  if(seasons.length===1&&seasons[0][0]===seasons[0][1])return seasons[0][0];
  const episodes=episodeRanges(name);
  if(episodes.length&&episodes.every(range=>range.season===episodes[0].season&&range.endSeason===episodes[0].season))return episodes[0].season;
}

function identifyFile(filename,folders,packSeason){
  const direct=episodeRanges(filename);
  if(direct.length)return direct;
  const season=singleSeason(filename)??folders.reverse().map(singleSeason).find(value=>value!==undefined)??packSeason;
  const numbered=filename.match(/(?:^|[^\p{L}\d])(?:episodio|cap[ií]tulo|cap|episode|ep)[ ._-]*(\d{1,4})(?![\p{L}\d])/iu)
    || filename.match(/^(?:e[ ._-]*)?(\d{1,3})(?:$|[ ._-])/i)
    || filename.match(/(?:^|[ ._-])-[ ._-]*(\d{1,3})(?=$|[ ._\[(-])/i);
  if(season===undefined||!numbered)return [];
  const episode=Number(numbered[1]);
  return [{season,episode,endSeason:season,endEpisode:episode}];
}

function selectEpisodeFile(videos,source,position){
  const episodic=Number.isInteger(position.season)&&Number.isInteger(position.episode);
  const mediaId=position.mediaId??position.id;
  const numbering=source.episodeNumbering;
  const strict=episodic&&(requiresEpisodeProof(source,mediaId));
  if(conflictsWithSeries(source.name,mediaId,position.season))return;
  const packSeason=strict?singleSeason(source.name||""):undefined;
  const entries=videos.flatMap(file=>{
    if(conflictsWithSeries(file.name,mediaId,position.season))return [];
    const folders=file.name.split(/[/\\]/);
    const filename=folders.pop().replace(/\.[^.]+$/,"");
    if(episodic&&/(?:^|[ ._-])(?:sample|trailer)(?:$|[ ._-])/i.test(filename))return [];
    const explicit=episodic?episodeRanges(filename):[];
    const absolute=episodic&&!explicit.length?absoluteRange(filename,numbering):null;
    const arcs=arcSeasons(file.name,numbering);
    if(arcs.length&&!arcs.includes(position.season)&&
      !(absolute&&absolute[0]===numbering.absolute&&absolute[1]===numbering.absolute))return [];
    return [{file,absolute,ranges:absolute?[]:episodic?identifyFile(filename,folders,packSeason):[]}];
  });
  const matches=({ranges,absolute})=>absolute?absolute[0]<=numbering.absolute&&numbering.absolute<=absolute[1]:
    ranges.some(range=>coversEpisode(range,position.season,position.episode,numbering));
  const candidates=entries.filter(entry=>!episodic||matches(entry)||(!entry.ranges.length&&!entry.absolute&&!strict));
  const byIndex=candidates.find(({file})=>file.index===source.fileIdx);
  if(byIndex)return byIndex.file;
  const name=source.filename?.replace(/\\/g,"/").toLowerCase();
  const byPath=name?candidates.filter(({file})=>{
    const path=file.name.replace(/\\/g,"/").toLowerCase();
    return path===name||path.endsWith("/"+name);
  }):[];
  if(byPath.length===1)return byPath[0].file;
  const filename=name?.split("/").at(-1);
  const byName=filename?candidates.filter(({file})=>file.name.split(/[/\\]/).at(-1).toLowerCase()===filename):[];
  if(byName.length===1)return byName[0].file;
  const exact=episodic?candidates.filter(matches):[];
  if(exact.length===1)return exact[0].file;
  if(!strict&&videos.length===1&&candidates.length===1)return candidates[0].file;
}

module.exports={compatibleRelease,selectEpisodeFile,conflictsWithSeries,explicitlyWrongEpisode,requiresEpisodeProof,matchesEpisodeFile};
