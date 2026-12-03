type Scope = "search"|"verify";
export type HttpHealth = {
 metric(provider:string,event:string,options?:{format?:string;count?:number;ms?:number}):void;
 observe(provider:string,stage:Scope,outcome:string,options?:{retryMs?:number}):void;
 state(provider:string,stage:Scope):{successes:number;failures:number;consecutive:number;wait_until:number}|undefined;
 known(media:string,source:unknown):{format:string;capability:string;state:string;verified_at:number|null;expires_at:number}|undefined;
 record(media:string,source:unknown,result:unknown):void;
 recordFrame(media:string,source:unknown,ms:number):void;
 firstFrame(media:string,source:unknown):number|undefined;
 searchTimes():Map<string,number>;
 samplePlayback(provider:string,session:string,grade:"stable"|"thin",margin?:number):void;
 playbackProfile(provider:string):{samples:number;success:number;margin?:number}|undefined;
 snapshot():unknown;
 close():void;
};
export function open(file:string,options?:{now?:()=>number}):HttpHealth;
