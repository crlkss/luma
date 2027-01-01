import {supabasePublicUrl as server,supabasePublicKey as publicKey} from "@/lib/luma/public-catalog-config";
import type {Media,Profile,Progress,WatchNote} from "@/lib/types";
import {readDeviceRecord,writeDeviceRecord} from "@/lib/luma/device-vault";

const endpoint=server+"/rest/v1/rpc/prisma_family_sync";
type DocumentSet={progress:Record<string,Progress>;watchlist:Record<string,Media>;watchnotes:Record<string,WatchNote>};
export type DocumentKind=keyof DocumentSet;
type Change={kind:DocumentKind;id:string;data:string|null;authoredAt:number};
type RemoteChange=Omit<Change,"authoredAt">&{revision:number};
type Account={selected:string;token:string;code?:string};
type CachedGroup={code:string;members:Profile[];links?:Record<string,string>};
const groupKey="web-group";
const isCode=(value:string)=>/^[a-f0-9]{48}$/i.test(value);
const newDocuments=():DocumentSet=>({progress:{},watchlist:{},watchnotes:{}});
const keys:DocumentKind[]=["progress","watchlist","watchnotes"];

export function browserFamily(fetcher:typeof fetch) {
  let code="";
  let members:Profile[]=[];
  const profileLinks=new Map<string,string>();
  let active:Account|undefined;
  let lastSync=0;
  let revision=0;
  let familyVersion=0;
  let data=newDocuments();
  let sync:Promise<void>|undefined;
  let timer:number|undefined;
  const ready=(async()=>{
    const saved=await readDeviceRecord<CachedGroup>(groupKey).catch(()=>undefined);
    if(saved&&isCode(saved.code)){
      code=saved.code;members=saved.members;
      for(const profile of members){
        const link=saved.links?.[profile.id];
        profileLinks.set(profile.id,link&&isCode(link)?link:code);
      }
    }
    else {
      try{code=sessionStorage.getItem("luma:web:group")||"";}catch{}
    }
    if(code&&!members.length)await roster().catch(()=>{});
  })();
  const pending=new Map<string,Map<string,Change>>();
  const requestKey=(row:Pick<Change,"kind"|"id">)=>row.kind+":"+row.id;
  const outboxKey=(id:string)=>"luma:web:outbox:"+id;
  function persistOutbox(id:string){
    try{localStorage.setItem(outboxKey(id),JSON.stringify([...pending.get(id)?.values()||[]]));}catch{}
  }

  async function rpc(values:object,signal?:AbortSignal,service?:"luma_profile"|"luma_community"|"luma_cast"|"luma_social_chat"|"luma_provider_sync") {
    const controller=new AbortController();
    const cancel=()=>controller.abort(signal?.reason);
    if(signal?.aborted)cancel();
    signal?.addEventListener("abort",cancel,{once:true});
    const timeout=setTimeout(()=>controller.abort(),8500);
    try{
      const response=await fetcher(service?server+"/rest/v1/rpc/"+service:endpoint,{method:"POST",credentials:"omit",redirect:"error",cache:"no-store",
        headers:{apikey:publicKey,"Content-Type":"application/json"},body:JSON.stringify({request:values}),signal:controller.signal});
      if(!response.ok)throw Error(service==="luma_profile"&&response.status===404?
        "La nube todavía no tiene activados los perfiles sociales.":"No se pudo conectar con la sincronización de Luma.");
      const result=await response.json();
      if(result.error)throw Error(result.error);
      return result;
    } finally {
      clearTimeout(timeout);signal?.removeEventListener("abort",cancel);
    }
  }
  async function persistGroup() {
    try{
      await writeDeviceRecord(groupKey,{code,members,links:Object.fromEntries(profileLinks)});
      sessionStorage.removeItem("luma:web:group");
    }catch{
      try{sessionStorage.setItem("luma:web:group",code);}catch{}
    }
  }
  function setCode(value:string) {
    if(!isCode(value))throw Error("La invitación del grupo no es válida.");
    code=value;
  }
  async function fetchRoster(key:string,signal?:AbortSignal):Promise<Profile[]> {
    const response=await rpc({action:"roster",code:key},signal);
    return (Array.isArray(response.profiles)?response.profiles:[]).flatMap((item:any)=>{
      const profile={...item.profile,...item,cloud:true};
      delete profile.profile;
      return typeof profile.id==="string"&&typeof profile.name==="string"?[profile]:[];
    });
  }
  async function roster(signal?:AbortSignal) {
    const current=code;
    if(!current)return;
    const next=await fetchRoster(current,signal);
    const merged=new Map(members.map(profile=>[profile.id,profile]));
    for(const profile of next){
      merged.set(profile.id,profile);
      if(!profileLinks.has(profile.id))profileLinks.set(profile.id,current);
    }
    members=[...merged.values()];familyVersion++;await persistGroup();
  }
  function require(id:string) {
    if(!active||active.selected!==id)throw Error("Abre primero este perfil con su PIN.");
    return active;
  }
  function authenticate(values:Account,profileCode=code){
    if(!values.selected||!values.token)throw Error("No se pudo abrir el perfil.");
    setCode(values.code??profileCode);
    profileLinks.set(values.selected,code);
    active={...values,code};
    revision=0;lastSync=0;data=newDocuments();familyVersion++;
    try{
      const saved:Change[]=JSON.parse(localStorage.getItem(outboxKey(values.selected))||"[]");
      const outbox=pending.get(values.selected)||new Map<string,Change>();
      for(const row of saved){if(!keys.includes(row.kind)||outbox.has(requestKey(row)))continue;outbox.set(requestKey(row),row);}
      for(const row of outbox.values()){if(row.data!==null)Object.assign(data[row.kind],{[row.id]:JSON.parse(row.data)});}
      pending.set(values.selected,outbox);
    }catch{}
  }
  const authorized=(account:Account,values:object,action:string,signal?:AbortSignal)=>
    rpc({...values,action,code:account.code,profileId:account.selected,token:account.token},signal);
  function recordSet(id:string) {
    require(id);
    return data;
  }
  async function refreshDocuments(signal?:AbortSignal) {
    if(sync)await sync;
    const account=active;
    if(!account)return;
    const outbox=pending.get(account.selected);
    if(Date.now()-lastSync<5000&&!outbox?.size)return;
    const task=(async()=>{
      for(let page=0;page<5;page++){
        const sent=[...(outbox?.values()||[])].slice(0,60);
        const reply=await authorized(account,{cursor:revision,changes:sent},"sync",signal);
        if(account!==active)return;
        for(const change of sent)if(outbox?.get(requestKey(change))===change)outbox.delete(requestKey(change));
        persistOutbox(account.selected);
        const received:RemoteChange[]=Array.isArray(reply.changes)?reply.changes:[];
        for(const row of received){
          if(!keys.includes(row.kind)||outbox?.has(requestKey(row)))continue;
          if(row.data===null)delete data[row.kind][row.id];
          else try{Object.assign(data[row.kind],{[row.id]:JSON.parse(row.data)});}catch{}
        }
        if(received.length){revision=received[received.length-1].revision;familyVersion++;}
        if(received.length<200&&!outbox?.size){lastSync=Date.now();return;}
      }
    })();
    sync=task;
    try{await task;}finally{if(sync===task)sync=undefined;}
  }
  function scheduleSync(){
    if(timer!==undefined)clearTimeout(timer);
    timer=window.setTimeout(()=>{
      timer=undefined;
      void refreshDocuments().catch(()=>{});
    },500);
  }
  window.addEventListener("online", scheduleSync);
  const profiles=(local:Profile[])=>[...members.map(item=>({...item,
    needsPin:active?.selected!==item.id,locked:!!item.locked||!!item.loginName,
  })),...local];
  return {
    ready,profiles,isCloud:(id:string)=>active?.selected===id||members.some(item=>item.id===id),
    mediaSession:()=>active?{profile:active.selected,token:active.token}:undefined,
    connected:()=>!!code,records:recordSet,version:()=>familyVersion,
    queue(id:string,kind:DocumentKind,key:string,value:unknown) {
      require(id);
      const row={kind,id:key,data:value===null?null:JSON.stringify(value),authoredAt:Date.now()};
      let outbox=pending.get(id);
      if(!outbox)pending.set(id,outbox=new Map());
      outbox.set(requestKey(row),row);
      persistOutbox(id);
      scheduleSync();
    },
    async edit(profile:Profile,signal?:AbortSignal) {
      await authorized(require(profile.id),{profile},"edit",signal);
      await roster(signal);
    },
    async request(input:Record<string,any>, local:Profile[], signal:AbortSignal) {
      const {action,...values}=input;
      let selected:string|undefined;
      switch(action){
        case "status": if(code&&!members.length)await roster(signal).catch(()=>{});break;
        case "refresh": await refreshDocuments(signal);if(code&&!members.length)await roster(signal).catch(()=>{});break;
        case "create": {
          if(code)throw Error("Este dispositivo ya tiene un grupo.");
          setCode((await rpc({action:"create"},signal)).code);
          await persistGroup();break;
        }
        case "join": {
          let invited=String(values.code||"").trim();
          if(invited.startsWith("prisma1.")){
            const decoded=JSON.parse(atob(invited.slice(8).replaceAll("-","+").replaceAll("_","/")));
            if(decoded.url?.replace(/\/$/,"")!==server)throw Error("La invitación pertenece a otro servidor.");
            invited=decoded.code;
          }
          if(!isCode(invited))throw Error("Revisa el código de invitación.");
          if(code&&code!==invited)throw Error("Este dispositivo ya tiene un grupo.");
          members=await fetchRoster(invited,signal);
          for(const profile of members)profileLinks.set(profile.id,invited);
          setCode(invited);await persistGroup();break;
        }
        case "share": {
          if(!code) throw Error("Crea un grupo o únete a uno.");
          return {code:"prisma1."+btoa(JSON.stringify({url:server,key:publicKey,code})).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"")};
        }
        case "login": case "unlock": {
          if(sync)await sync.catch(()=>{});
          const profileCode=profileLinks.get(values.profileId)??code;
          const handle=action==="login"?values.handle:members.find(item=>item.id===values.profileId)?.loginName;
          const byUser=action==="login"||handle&&/^\d{4}$/.test(values.pin);
          const reply=await rpc(byUser?{action:"login",handle,pin:values.pin}:
            {action,code:profileCode,profileId:values.profileId,pin:values.pin},signal);
          if(action==="unlock"&&byUser&&reply.selected!==values.profileId)
            throw Error("Vuelve a iniciar sesión con el usuario actual del perfil.");
          selected=reply.selected||values.profileId;
          authenticate({...reply,selected},profileCode);
          if(action==="login"&&!members.some(profile=>profile.id===selected)){
            members=[...members,{id:selected!,name:values.handle,loginName:values.handle,color:"#303030",cloud:true,locked:true}];
          }
          await persistGroup();
          if(action==="login")await roster(signal).catch(()=>{});
          void refreshDocuments().catch(()=>{});
          break;
        }
        case "add": {
          const existing=local.find(item=>item.id===values.localId);
          const profile=existing||{name:values.name,color:values.color,avatar:values.avatar};
          if(!profile.name?.trim()||!/^[a-z0-9_-]{3,32}$/.test(values.handle)||!/^\d{4}$/.test(values.pin))
            throw Error("Escribe un nombre, un usuario válido y un PIN de cuatro dígitos.");
          if(sync)await sync.catch(()=>{});
          const profileId=crypto.randomUUID();
          const reply=await rpc({action:code?"add":"register",code:code||null,profileId,
            profile:{name:profile.name,color:profile.color,avatar:profile.avatar},handle:values.handle,pin:values.pin},signal);
          selected=reply.selected||profileId;
          authenticate({...reply,selected});
          members=[...members,{...profile,id:selected!,loginName:values.handle,cloud:true,locked:true}];
          await persistGroup();
          void refreshDocuments().catch(()=>{});
          break;
        }
        case "pin": case "claim": {
          const profile=members.find(item=>item.id===values.profileId);
          if(!profile)throw Error("No se encontró tu perfil.");
          if(action==="claim"&&!profile.locked&&active?.selected!==profile.id){
            const profileCode=profileLinks.get(profile.id)??code;
            const reply=await rpc({action:"edit",code:profileCode,profileId:profile.id,profile,pin:values.pin,handle:values.handle},signal);
            authenticate({...reply,selected:profile.id},profileCode);
          }else{
            const account=require(profile.id);
            const reply=await authorized(account,{profile,pin:values.pin,handle:values.handle},"edit",signal);
            if(reply.token)account.token=reply.token;
          }
          selected=profile.id;
          members=members.map(item=>item.id===selected?{...item,locked:!!values.pin,loginName:values.handle||item.loginName}:item);
          await persistGroup();break;
        }
        default: {
          if(action==="providers-sync"||action==="cast"||action==="community"||/^profile-(?:card|review)-(?:get|banner|avatar|add|remove)$/.test(action)){
            const session=require(values.profileId);
            return {...await rpc({...values,action,profileId:session.selected,token:session.token},signal,action==="providers-sync"?"luma_provider_sync":action==="cast"?"luma_cast":action==="community"?"luma_community":"luma_profile"),configured:true,connected:true};
          }
          if(/^social-[a-z-]+$/.test(action)){
            const session=require(values.profileId);
            return {...await rpc({...values,action,profileId:session.selected,token:session.token},signal,"luma_social_chat"),configured:true,connected:true};
          }
          if(!/^(party|social)-[a-z-]+$/.test(action))throw Error("Función desconocida.");
          return {...await authorized(require(values.profileId),values,action,signal),configured:true,connected:true};
        }
      }
      return {connected:!!code,configured:true,selected,profiles:profiles(local),lastSync:lastSync||undefined,familyVersion};
    }
  };
}
