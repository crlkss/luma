import type {ProviderLookup} from "../http-adapter";
import type {EpisodeNumbering} from "../types";

export type ResolveRequest = ProviderLookup & {
  numbering?: {current?:EpisodeNumbering;pending:Promise<EpisodeNumbering|null>};
  operationId?:string;
  localOrigin?:string;
  maxQuality?:number;
  preferredLanguage?:string;
  purpose?:"download";
};
