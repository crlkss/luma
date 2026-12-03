export function secret(name:string):string {return process.env[name] || "";}
export function hasTmdb(){return !!(secret("TMDB_TOKEN") || secret("TMDB_API_KEY"));}
