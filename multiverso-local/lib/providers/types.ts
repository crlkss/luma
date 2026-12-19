import type {HttpAdapter} from "../http-adapter";
import type {ResolveRequest} from "../luma/connect";

export type {ResolveRequest};
export type Provider=HttpAdapter<ResolveRequest>;
