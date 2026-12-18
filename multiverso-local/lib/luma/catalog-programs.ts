import type {Media} from "../types";

// TMDB's editorial/live formats. Keep scripted soaps and regular dramas.
export const editorialTvGenres = new Set([10763,10764,10767]);
const programGenres=/^(?:talk[ -]?show|reality(?:[ -]?tv)?|game[ -]?show|news|livestream|live tv|awards? show|special event|variety show|variety)$/i;
const programTitle=/(?:^|\b)(?:the tonight show(?: starring)?(?: jimmy fallon| jay leno)?|the late show(?: with stephen colbert)?|late night with (?:seth meyers|jimmy fallon)|the late late show(?: with (?:james corden|craig ferguson))?|jimmy fallon|jimmy kimmel live|the daily show|last week tonight|real time with bill maher|the view|the talk|the graham norton show|the kelly clarkson show|the jennifer hudson show|the drew barrymore show|good morning america|today show|saturday night live|conan|ellen|la resistencia|el hormiguero|la revuelta|late motiv|running man|knowing bros|men on a mission|i live alone|2 days(?: &| and) 1 night|weekly idol|you quiz on the block|amazing saturday|radio star|hangout with yoo|the return of superman|new journey to the west|sixth sense|i can see your voice|the manager|omniscient interfering view|my little old boy|music bank|inkigayo|show! music core|m countdown|king of masked singer)(?:\b|$)/i;

// The default Mexican TV shelves are intended for scripted Western catalog.
// Anime and Korean dramas remain available through their explicit categories.
const westernLanguages = new Set([
  "en","es","fr","de","it","pt","nl","sv","no","da","fi","is","ga","cy",
  "pl","cs","sk","hu","ro","bg","hr","sr","sl","et","lv","lt","uk","el","he",
]);
export const westernTvCountries = [
  "US","CA","MX","AR","BR","CL","CO","PE","UY","EC","VE","CR","PA","DO","CU","PR",
  "GB","IE","FR","DE","ES","PT","IT","NL","BE","LU","CH","AT","DK","SE","NO","FI","IS",
  "PL","CZ","SK","HU","RO","BG","GR","CY","EE","LV","LT","UA","HR","SI","RS","BA","ME","MK","AL","MT",
  "AU","NZ",
].join("|");

export function isWesternTv(media:Pick<Media,"type"|"originalLanguage">){
  if(media.type!=="tv")return true;
  const language=media.originalLanguage?.toLowerCase().split("-")[0];
  return !!language&&westernLanguages.has(language);
}

export function wantsWesternTv(facet:string){
  return facet!=="Anime"&&facet!=="K-dramas";
}

export function catalogProgramTitle(title:unknown,genres:unknown=[]){
  const name=typeof title==="string"?title.trim():"";
  const labels=Array.isArray(genres)?genres:[];
  return labels.some(genre=>typeof genre==="string"&&programGenres.test(genre.trim())) || (!!name&&programTitle.test(name));
}

export function catalogProgram(media:Media){
  return media.type==="tv"&&(
    !!media.live||!!media.liveChannel||
    !!media.genres?.some(id=>editorialTvGenres.has(id)) ||
    catalogProgramTitle(`${media.title} ${media.originalTitle||""}`)
  );
}

export function catalogProgramGenres(genres:unknown){
  return Array.isArray(genres)&&genres.some(genre=>typeof genre==="string"&&programGenres.test(genre.trim()));
}
