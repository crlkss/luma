type Pool = <T>(lane:string,signal:AbortSignal,work:()=>Promise<T>)=>Promise<T>;
export function createPool(max?:number,perLane?:number|((lane:string)=>number)):Pool;
export function collectBounded<T>(items:T[],visit:(item:T,signal:AbortSignal)=>Promise<void>,options?:{signal?:AbortSignal;concurrency?:number;pool?:Pool;lane?:(item:T)=>string}):Promise<void>;
export function firstVerified<T,R>(items:T[],verify:(item:T,signal:AbortSignal)=>Promise<R|null>,options?:{signal?:AbortSignal;concurrency?:number;timeout?:number;budget?:number;onError?:(error:unknown,item:T)=>void}):Promise<R|null>;
export function firstVerifiedByTransport<T extends {kind:string},R>(items:T[],verify:(item:T,signal:AbortSignal)=>Promise<R|null>,options?:{signal?:AbortSignal;concurrency?:number;timeout?:number;budget?:number;onError?:(error:unknown,item:T)=>void}):Promise<R|null>;
