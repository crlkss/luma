import {z} from "zod";

const mediaKey = z.string().min(1).max(180);
const text = z.string().min(1).max(300);
const httpsUrl = z.string().max(2048).refine(value => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.username && !url.password;
});
const title = z.object({key:mediaKey,title:text,year:z.number().int().min(1800).max(2200).optional()});
const segment = z.object({start:z.number().finite().nonnegative(),end:z.number().finite().positive().nullable()})
  .refine(({start,end})=>end===null||end>start);
const timeline = z.object({
  intro:z.array(segment).max(32),recap:z.array(segment).max(32),credits:z.array(segment).max(32),
  preview:z.array(segment).max(32),postCredits:z.array(segment).max(32),
});
export const skipQuery = z.object({
  type:z.enum(["movie","tv"]).default("tv"),
  tmdb_id:z.coerce.number().int().positive().max(999999999).optional(),
  imdb_id:z.string().regex(/^tt\d{7,10}$/).optional(),
  season:z.coerce.number().int().nonnegative().max(9999).optional(),
  episode:z.coerce.number().int().positive().max(99999).optional(),
  duration_ms:z.coerce.number().int().positive().max(86400000),
  anime:z.literal("1").optional(),
}).refine(query => Boolean(query.tmdb_id || query.imdb_id) && (
  query.type === "tv" ? query.season !== undefined && query.episode !== undefined
    : query.season === undefined && query.episode === undefined
));
const lookup = z.object({mediaKey});
const contracts = {
  catalog:{input:z.object({query:text,page:z.number().int().positive().max(500)}),output:z.array(title).max(100)},
  metadata:{input:lookup,output:title.nullable()},
  subtitles:{input:lookup.extend({language:z.string().min(2).max(20)}),output:z.array(z.object({language:text,url:httpsUrl})).max(50)},
  skip:{input:skipQuery,output:timeline},
  recommendations:{input:lookup,output:z.array(title).max(100)},
  sources:{input:lookup,output:z.array(z.object({title:text,url:httpsUrl})).max(100)},
};
type Capability = keyof typeof contracts;
type Input<K extends Capability> = z.output<(typeof contracts)[K]["input"]>;
type Output<K extends Capability> = z.output<(typeof contracts)[K]["output"]>;
type Handler<K extends Capability> = (input: Input<K>, signal: AbortSignal) => Promise<Output<K>>;
type Result<T> = {ok:true;value:T} | {
  ok:false;reason:"unavailable"|"invalid-input"|"invalid-output"|"busy"|"failed"|"cancelled"|"timeout";
};

export function createExtensionRegistry(grants: ReadonlyMap<string, ReadonlySet<Capability>>) {
  const handlers = new Map<string, (input: never, signal: AbortSignal) => Promise<unknown>>();
  const active = new Set<string>();
  return {
    register<K extends Capability>(manifest: {id:string; version:1; capability:K}, handler: Handler<K>) {
      const {id,version,capability} = manifest;
      if (!/^[a-z0-9][a-z0-9.-]{0,63}$/.test(id)||version!==1||!grants.get(id)?.has(capability)) {
        throw new Error("Capacidad de Luma sin autorización o versión incompatible.");
      }
      const key = JSON.stringify([id,capability]);
      if (handlers.has(key)) throw new Error("La capacidad ya está registrada.");
      handlers.set(key,handler);
    },
    async invoke<K extends Capability>(id:string,capability:K,input:unknown,signal?:AbortSignal): Promise<Result<Output<K>>> {
      const key = JSON.stringify([id,capability]);
      const handler = handlers.get(key);
      if (!handler) return {ok:false,reason:"unavailable"};
      if (signal?.aborted) return {ok:false,reason:"cancelled"};
      if (active.has(key)) return {ok:false,reason:"busy"};
      const contract = contracts[capability];
      const parsed = contract.input.safeParse(input);
      if (!parsed.success) return {ok:false,reason:"invalid-input"};

      const deadline = AbortSignal.timeout(10000);
      const operation = signal ? AbortSignal.any([signal,deadline]) : deadline;
      let onAbort: () => void = () => {};
      const cancelled = new Promise<Result<Output<K>>>(resolve => {
        onAbort = () => resolve({ok:false,reason:signal?.aborted?"cancelled":"timeout"});
        operation.addEventListener("abort",onAbort,{once:true});
      });
      active.add(key);
      const task = Promise.resolve().then(() => {
        operation.throwIfAborted();
        return handler(parsed.data as never,operation);
      }).then((value): Result<Output<K>> => {
        const result = contract.output.safeParse(value);
        return result.success ? {ok:true,value:result.data as Output<K>} : {ok:false,reason:"invalid-output"};
      }).catch((): Result<Output<K>> => ({ok:false,reason:"failed"})).finally(()=>active.delete(key));
      return Promise.race([task,cancelled]).finally(()=>operation.removeEventListener("abort",onAbort));
    },
  };
}
