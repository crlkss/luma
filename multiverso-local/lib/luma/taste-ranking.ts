import {mediaKey,type Media,type Progress,type WatchNote} from "../types";
import {catalogProgram,curatedTv,hasReleased,isWesternLanguage,isWesternTv} from "./catalog-programs";
import {fuzzyTitleScore} from "./catalog-search";

const ignoredWords=new Set(("acerca ahora algo algun alguna anda ante aquel aqui asi bajo cada casi como con contra cuando cual cuales cuyo donde desde despues durante ella ellas ello ellos entre eran esa esas ese eso esta estas este estos fue fueron hace hacia hasta hay incluso juego las les los mas mediante menos mientras mismo muchas mucho muy nada nadie otra otro para parte pero poco porque puede pueden primera quien realidad sera sobre solo son sus tambien tanto tiene tienen toda todas todo todos tras una unas uno unos vez vida mundo historia serie series pelicula peliculas anime the and for from his her into its more she that their them they this was were what when where who with world young after before through").split(" "));
const topics={
  crimen:["detective","policial","policia","asesinato","criminal","investigacion","crimen","crimenes","detectives","policias","pistas","murder","detective","crime"],
  magia:["magia","hechizo","hechicero","bruja","mago","fantasia","magic","witch","wizard"],
  espacio:["espacio","extraterrestre","espacial","planeta","galaxia","space","alien","interstellar"],
  futuro:["futuro","viaje temporal","viajes en el tiempo","distopia","futurista","inteligencia artificial","robot","cyberpunk","future","dystopia","time travel"],
  aventura:["accion","aventura","batalla","combate","superheroe","heroes","pelea","artes marciales","action","battle","martial arts"],
  romance:["amor","romance","romantica","romantico","enamora","enamorarse","enamorada","pareja","noviazgo","primer amor","triangulo amoroso","amor secreto","love","romantic"],
  terror:["terror","horror","miedo","pesadilla","embrujado","demonio","zombi","sangriento","sobrenatural","haunted","zombie"],
  humor:["comedia","divertida","risa","reir","humor","graciosa","comedy","funny","humorous"],
  familia:["familia","ninos","infantil","familiar","family","children"],
  supervivencia:["supervivencia","sobrevivir","desastre","apocalipsis","atrapado","survival","apocalypse","disaster"],
  escuela:["instituto","secundaria","estudiantes","colegio","universidad","universitaria","campus","high school"],
  trabajo:["oficina","empresa","empresario","contrato","heredero","compañeros de trabajo","office","workplace"],
  historico:["epoca","dinastia","joseon","reinado","historica","palacio","historical","period drama"],
  deporte:["deporte","deportes","futbol","baloncesto","competencia","atleta","sports","soccer","basketball"],
} as const;
type Topic=keyof typeof topics;
const genresByTopic:Partial<Record<Topic,number[]>>={
  crimen:[80,9648],magia:[14,10765],espacio:[878,10765],futuro:[878,10765],
  aventura:[12,28,10759],romance:[10749],terror:[27],humor:[35],familia:[10751,10762],
};
const groups:Record<number,string>={10759:"action",28:"action",12:"adventure",10765:"speculative",14:"speculative",
  878:"speculative",18:"drama",35:"comedy",80:"crime",9648:"mystery",53:"thriller",
  27:"horror",10751:"family",10762:"family",16:"animation",10749:"romance",99:"documentary"};

const normalize=(text:string)=>text.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const includesWord=(text:string,word:string)=>(" "+text+" ").includes(" "+word+" ");
const extractTopics=(text:string)=>Object.entries(topics).filter(([,terms])=>terms.some(term=>includesWord(text,term))).map(([topic])=>topic as Topic);
const words=(text:string)=>[...new Set(normalize(text).split(" ").filter(word=>word.length>=4&&!ignoredWords.has(word)&&!/^\d+$/.test(word)))].slice(0,64);

export function titleAliases(media:Media){
  const aliases=[mediaKey(media)];
  if(media.imdb)aliases.push(media.type+":imdb:"+media.imdb.toLowerCase());
  if(media.tmdbId)aliases.push(media.type+":"+media.tmdbId);
  if(/^\d{4}$/.test(media.year)){
    for(const title of new Set([normalize(media.title),normalize(media.originalTitle||"")])){
      if(title)aliases.push([media.type,title,media.year].join(":"));
    }
  }
  return aliases;
}

export function recommendationFamily(media:Media){
  const language=media.originalLanguage?.toLowerCase().split("-")[0];
  if(language==="ja"&&media.genres?.includes(16))return "anime";
  if(media.type==="tv"&&language==="ko"&&media.genres?.includes(18))return "kdrama";
  if(media.genres?.includes(16)){
    const context=normalize([media.synopsisTerms,media.overview,...(media.keywords??[])].join(" "));
    if(/\b(adult animation|adult humor|animacion adulta|satira|satire|humor negro|black comedy|parodia|parody)\b/.test(context))return "adult-animation";
    if(media.genres.includes(10751)||media.genres.includes(10762))return "family-animation";
    return "animation";
  }
  return media.type;
}

function describe(media:Media){
  const text=normalize([media.overview||"",...(media.keywords??[]),media.synopsisTerms??"",...(media.cast??[])].join(" ").slice(0,2000));
  const title=normalize([media.title,media.originalTitle].join(" "));
  const franchise=normalize((media.originalTitle||media.title).split(/[:–—]/)[0]).replace(/\s+(?:(?:part|parte|chapter|capitulo)\s+)?(?:\d+|ii|iii|iv|v|vi|vii|viii|ix|x)$/i,"");
  const genre=media.genres??[];
  const parody=/\b(parody|parodies|parodia|parodias|spoof|slapstick|burlesque|satira|satire|humor absurdo|comedia absurda|comedia disparatada)\b/.test(text+" "+title);
  const horror=genre.includes(27)||/\b(terror|horror|slasher|asesino enmascarado|paranormal|sobrenatural|embrujad[oa]|fantasma|fantasmas|monstruo|monstruos|zombie|zombies|mansion maldita)\b/.test(text);
  const standup=/\b(stand up|standup|monologo|comediante|comedy special)\b/.test(text);
  const spookyComedy=genre.includes(35)&&!standup&&(
    genre.includes(27)|| (parody&&horror) ||
    ((genre.includes(14)||genre.includes(878))&&horror) ||
    /\b(scary movie|ghostbusters|beetlejuice|gremlins)\b/.test(title));
  return {
    spookyComedy,parody,title,franchise,
    family:recommendationFamily(media),
    groups:new Set((media.genres??[]).map(id=>groups[id]??String(id))),
    topics:new Set(extractTopics(text)),
    words:new Set(words(text)),
    year:Number(media.year),
  };
}
type Description=ReturnType<typeof describe>;

export function recommendationIntent(prompt:string){
  const text=normalize(prompt);
  const [positive,...negative]=text.split(/\b(?:sin|evita|excepto|nada de)\s+/);
  const movie=/\b(peliculas?|pelis?|cine|films?)\b/.test(positive);
  const tv=/\b(series?|temporadas?)\b/.test(positive);
  const anime=/\b(anime|animacion japonesa)\b/.test(positive);
  const kdrama=/\b(k ?dramas?|doramas?|dramas? coreanos?|series coreanas)\b/.test(positive);
  return {positive,type:movie===tv?undefined:movie?"movie" as const:"tv" as const,
    family:anime===kdrama?undefined:anime?"anime":"kdrama",
    include:extractTopics(positive),exclude:extractTopics(negative.join(" ")),
    words:words(positive).filter(word=>!["recomienda","recomiendame","gustaria","parecido","parecidas","quiero","quisiera","reciente","recientes"].includes(word)),
    decade:Number(positive.match(/\b(19[2-9]0|20[0-3]0)s?\b/)?.[1])||undefined,
    recent:/\b(nuev[oa]s?|recientes?|estrenos?|modern[oa]s?)\b/.test(positive),
  };
}

export function referencedTitle(prompt:string,items:Media[]){
  const name=prompt.match(/\b(?:como|parecid[oa]s? a|similar(?:es)? a)\s+(.+?)(?:\s+(?:pero|sin|excepto)\b|[.!?;,]|$)/i)?.[1]?.trim();
  if(!name||name.length<2)return;
  return items.map(media=>({media,score:fuzzyTitleScore(name,[media.title,media.originalTitle])}))
    .filter(result=>result.score>=(name.length<6?.96:.84))
    .sort((a,b)=>b.score-a.score)[0]?.media;
}

export function recommendationSignals(progress:Progress[],notes:WatchNote[],watchlist:Media[],now=Date.now(),hidden:ReadonlySet<string>=new Set()){
  const ratings=new Map(notes.map(note=>[note.key,note.rating]));
  const saved=watchlist.flatMap(media=>titleAliases(media));
  const savedKeys=new Set(saved);
  const entries=new Map<string,{media:Media;weight:number;negative:number;seen:boolean;episodes:Set<string>;lastActive:number}>();
  const keysByAlias=new Map<string,string>();
  function record(media:Media){
    if(media.id<1||media.live||catalogProgram(media))return;
    const aliases=titleAliases(media);
    const key=aliases.map(alias=>keysByAlias.get(alias)).find(Boolean)??aliases[0];
    let entry=entries.get(key);
    if(!entry){entry={media,weight:0,negative:0,seen:false,episodes:new Set(),lastActive:0};entries.set(key,entry);}
    for(const alias of aliases)keysByAlias.set(alias,key);
    if(!entry.media.overview&&media.overview)entry.media=media;
    return entry;
  }
  for(const media of watchlist.slice(0,400)){
    const entry=record(media);
    if(entry)entry.weight=Math.max(entry.weight,.24);
  }
  for(const row of [...progress].sort((a,b)=>(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0)).slice(0,650)){
    const entry=record(row.media);
    if(!entry)continue;
    const completion=row.duration>0?Math.max(0,Math.min(1,row.seconds/row.duration)):0;
    const timestamp=Date.parse(row.updatedAt);
    const days=Math.max(0,(now-timestamp)/86_400_000);
    const freshness=Number.isFinite(days)? .82*Math.exp(-days/8)+.18*Math.exp(-days/42):.03;
    if(row.seconds>=90||completion>=.12)entry.seen=true;
    if(row.seconds>=90&&completion<.10&&days<14)entry.negative=Math.max(entry.negative,.12*freshness);
    if(row.seconds>=120&&completion>=.04){
      if(Number.isFinite(timestamp))entry.lastActive=Math.max(entry.lastActive,timestamp);
      const signal=(.55+1.6*Math.sqrt(completion)+Number(completion>=.8)*.45)*freshness;
      entry.weight=Math.max(entry.weight,signal);
      if(days<=14&&row.media.type==="tv"&&completion>=.55)entry.episodes.add(row.key);
    }
  }
  for(const entry of entries.values()){
    if(entry.weight>.8)entry.negative=0;
    entry.weight+=Math.min(6,Math.max(0,entry.episodes.size-1))*.12*Math.exp(-Math.max(0,now-entry.lastActive)/86400000/8);
    const rating=titleAliases(entry.media).map(key=>ratings.get(key)).find(value=>typeof value==="number");
    if(typeof rating==="number"&&rating<6){entry.negative=1+(6-rating)*.35;entry.weight=0;}
    else if(typeof rating==="number"&&rating>=7)entry.weight+=(.35+(rating-7)*.18)*(.25+.75*Math.exp(-Math.max(0,now-entry.lastActive)/86400000/21));
  }
  const candidates=[...entries.values()].filter(entry=>entry.weight>0).sort((a,b)=>b.weight-a.weight||b.lastActive-a.lastActive);
  const recent=candidates.filter(entry=>entry.lastActive>now-21*86400000&&entry.weight>=.13);
  const positive=recent.length?recent.slice(0,10):candidates.slice(0,8);
  const negative=[...entries.values()].filter(entry=>entry.negative>0).sort((a,b)=>b.negative-a.negative).slice(0,14);
  const seen=new Set<string>(hidden);
  for(const [alias,key] of keysByAlias){
    const entry=entries.get(key)!;
    if(entry.seen||entry.negative>=1)seen.add(alias);
  }
  for(const [key,rating] of ratings)if(rating!=null&&rating<6)seen.add(key);
  return {positive,negative,seen,saved:savedKeys};
}

function overlap<T>(left:Set<T>,right:Set<T>){
  if(!left.size||!right.size)return 0;
  let common=0;
  for(const item of left)if(right.has(item))common++;
  return common/Math.sqrt(left.size*right.size);
}
function textSimilarity(left:Set<string>,right:Set<string>,weights:Map<string,number>){
  if(!left.size||!right.size)return 0;
  let shared=0;
  for(const word of left)if(right.has(word))shared+=weights.get(word)??1;
  return Math.min(1,shared/Math.sqrt(left.size*right.size)/2);
}
function similarity(a:Description,b:Description,weights:Map<string,number>){
  if(a.family!==b.family&&[a.family,b.family].some(family=>["anime","kdrama","adult-animation","family-animation","animation"].includes(family)))return 0;
  const sharedGenres=overlap(a.groups,b.groups);
  const genericDrama=a.groups.has("drama")&&b.groups.has("drama")&&
    ![...a.groups].some(group=>group!=="drama"&&b.groups.has(group));
  const themes=overlap(a.topics,b.topics);
  const synopsis=textSimilarity(a.words,b.words,weights);
  const sameFamily=a.family===b.family;
  return (genericDrama?.07:.42)*sharedGenres+.35*themes+.23*synopsis+
    (sameFamily&&(a.family==="anime"||a.family==="kdrama")?.08:0);
}
function hasTopic(media:Media,doc:Description,topic:Topic){
  return doc.topics.has(topic)||(genresByTopic[topic]??[]).some(id=>media.genres?.includes(id));
}

export function rankMexicanTitles(items:Media[],signals:ReturnType<typeof recommendationSignals>,options:{
  semantic?:ReadonlyMap<string,number>;prompt?:string;anchor?:Media;excluded?:ReadonlySet<string>;recent?:ReadonlySet<string>;shuffle?:boolean;round?:number;limit?:number;year?:number;
}={}){
  const {anchor,excluded,recent,shuffle=false,round=0,limit=18,year=new Date().getFullYear()}=options;
  const intent=recommendationIntent(options.prompt??"");
  const today=options.year?year+"-12-31":new Date().toISOString().slice(0,10);
  const anchorDoc=anchor?describe(anchor):undefined;
  const anchorKeys=new Set(anchor?titleAliases(anchor):[]);
  const used=new Set<string>();
  const documents=items.flatMap(media=>{
    if(!media.poster||media.live||media.id<1||catalogProgram(media)||!hasReleased(media,today))return [];
    const keys=titleAliases(media);
    if(keys.some(key=>used.has(key)||signals.seen.has(key)||excluded?.has(key)||anchorKeys.has(key)))return [];
    const doc=describe(media);
    const regionalLanguage=media.originalLanguage?.toLowerCase().split("-")[0];
    const anchorLanguage=anchor?.originalLanguage?.toLowerCase().split("-")[0];
    const mexicanLanguage=!regionalLanguage||["en","es","pt"].includes(regionalLanguage);
    const explicitlyInternational=doc.family==="anime"||doc.family==="kdrama"||
      (!!anchorLanguage&&regionalLanguage===anchorLanguage&&!["en","es","pt"].includes(anchorLanguage));
    if(!mexicanLanguage&&!explicitlyInternational&&!options.prompt)return [];
    if(media.type==="movie"&&media.originalLanguage&&!anchor&&doc.family!=="anime"&&!isWesternLanguage(media)&&!options.prompt)return [];
    if(media.type==="tv"&&!curatedTv(media,doc.family==="anime"?"Anime":doc.family==="kdrama"?"K-dramas":""))return [];
    if((intent.type&&intent.type!==media.type)||(intent.family&&intent.family!==doc.family))return [];
    if(anchorDoc&&(anchor!.type!==media.type||anchorDoc.family!==doc.family||
      (doc.family==="tv"&&isWesternTv(anchor!)&&!isWesternTv(media))))return [];
    if(intent.exclude.some(topic=>hasTopic(media,doc,topic)))return [];
    if(intent.decade&&Math.floor(doc.year/10)*10!==intent.decade)return [];
    if(intent.recent&&(!doc.year||doc.year<year-4||doc.year>year))return [];
    for(const key of keys)used.add(key);
    return [{media,doc}];
  });
  const frequency=new Map<string,number>();
  for(const {doc} of documents)for(const word of doc.words)frequency.set(word,(frequency.get(word)??0)+1);
  const weights=new Map([...frequency].map(([word,count])=>[word,1+Math.log((documents.length+1)/(count+1))]));
  const positive=signals.positive.map(item=>({...item,doc:describe(item.media)}));
  const negative=signals.negative.map(item=>({...item,doc:describe(item.media)}));
  const query=new Set(intent.words);
  const scores=documents.flatMap(({media,doc})=>{
    const related=anchorDoc?similarity(anchorDoc,doc,weights):0;
    const franchise=!!anchorDoc&&anchorDoc.franchise.split(" ").length>=2&&anchorDoc.franchise===doc.franchise;
    if(anchorDoc?.spookyComedy&&!franchise&&!doc.spookyComedy)return [];
    if(anchorDoc?.parody&&!anchorDoc.spookyComedy&&!doc.parody&&related<.39)return [];
    if(anchorDoc&&!franchise&&related<.2&&!(anchorDoc.spookyComedy&&doc.spookyComedy))return [];
    const affinities=positive.map(seed=>similarity(seed.doc,doc,weights)*seed.weight).sort((a,b)=>b-a);
    const aversion=Math.max(0,...negative.map(seed=>similarity(seed.doc,doc,weights)*seed.negative));
    const queryTopics=intent.include.filter(topic=>hasTopic(media,doc,topic)).length;
    if(intent.include.length&&!queryTopics)return [];
    const queryMatch=textSimilarity(query,doc.words,weights);
    const titleMatch=intent.words.some(word=>word.length>=5&&includesWord(normalize(media.title),word));
    const goodYear=doc.year>=1900&&doc.year<=year;
    const freshness=goodYear?Math.exp(-(year-doc.year)/(shuffle?10:15)):.36;
    const confidence=media.voteCount===undefined?.68:media.voteCount/(media.voteCount+25);
    const quality=Number.isFinite(media.rating)&&media.rating>0?(media.rating*confidence+6.4*(1-confidence))/10:.61;
    const taste=(affinities[0]??0)+.24*(affinities[1]??0)+.10*(affinities[2]??0);
    const semantic=options.semantic?.get(media.type+":"+(media.tmdbId||media.id))??0;
    const compatibleInterest=positive.some(seed=>seed.doc.family===doc.family);
    const semanticAffinity=compatibleInterest||anchorDoc?.family===doc.family?Math.max(0,(semantic-.30)/.70):0;
    if(aversion>=.65&&taste<aversion*.6)return [];
    const personal=!anchor&&!options.prompt&&positive.length>0;
    const familyWeight=personal?Math.max(0,...positive.filter(seed=>seed.doc.family===doc.family).map(seed=>seed.weight)):0;
    const familyBonus=(doc.family==="kdrama"||doc.family==="anime")?familyWeight*.12:0;
    if(personal&&!shuffle&&taste<.21&&semanticAffinity<.27)return [];
    const repeated=recent&&titleAliases(media).some(key=>recent.has(key));
    const clamp=(value:number)=>Math.max(0,Math.min(1,value));
    const affinity=clamp(taste*.65+semanticAffinity*.55);
    const play=clamp(.12+.62*affinity+.16*quality+.10*freshness);
    const finish=clamp(.10+.52*affinity+.32*quality);
    const save=clamp(.08+.72*affinity+.12*quality);
    const watchTime=clamp(finish*(media.type==="tv"?1:.8));
    const hide=clamp(aversion*.60+(personal&&!compatibleInterest?.18:0));
    const multiTask=.35*finish+.25*play+.20*save+.20*watchTime-.50*hide;
    const score=Number(franchise)*3.4+Number(!!anchorDoc?.spookyComedy&&doc.spookyComedy)*1.5+related*5.4+taste*(shuffle?1.8:query.size?.45:1.6)+semanticAffinity*1.15+multiTask*1.2+familyBonus+queryMatch*2.5+
      (intent.include.length?queryTopics/intent.include.length*2.1:0)+(titleMatch?.46:0)+
      quality*.75+freshness*(shuffle?.55:.35)-aversion*(shuffle?1.15:.89)-(repeated?2.4:0)+
      Number(titleAliases(media).some(key=>signals.saved.has(key)))*.15+((media.id+round*7)%17)*.006;
    return [{media,doc,score}];
  }).sort((a,b)=>b.score-a.score||a.media.id-b.media.id).slice(0,100);
  const selected:typeof scores=[];
  const familyCounts=new Map<string,number>();
  while(scores.length&&selected.length<limit){
    let best=0, bestScore=-Infinity;
    for(const [index,item] of scores.entries()){
      const redundancy=selected.reduce((highest,pick)=>Math.max(highest,similarity(pick.doc,item.doc,weights)),0);
      const count=familyCounts.get(item.doc.family)??0;
      const score=item.score-redundancy*.7-(intent.family||intent.type||anchor?0:Math.max(0,count-1)*.23);
      if(score>bestScore){best=index;bestScore=score;}
    }
    const [picked]=scores.splice(best,1);
    selected.push(picked);
    familyCounts.set(picked.doc.family,(familyCounts.get(picked.doc.family)??0)+1);
  }
  if(anchorDoc)selected.sort((a,b)=>(b.media.voteCount??0)-(a.media.voteCount??0)||
    (b.media.popularity??0)-(a.media.popularity??0)||b.score-a.score);
  return selected.map(item=>item.media);
}
