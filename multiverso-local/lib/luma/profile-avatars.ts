export type AvatarOption={key:string;name:string;image:string;credit?:string;link?:string};
export const avatarStyles=[
  ["lorelei","Retratos"],["pixel-art","Píxel"],["bottts","Robots"],
  ["notionists","Editorial"],["fun-emoji","Expresiones"],["thumbs","Abstractos"],
] as const;

export function presetAvatars(style:typeof avatarStyles[number][0]):AvatarOption[]{
  return Array.from({length:8},(_,index)=>{
    const id=`${style}-${index+1}`;
    return {key:"luma:"+id,name:`${avatarStyles.find(item=>item[0]===style)?.[1]} ${index+1}`,
      image:`profile-avatars/${id}.png`};
  });
}

function allowedImage(value:unknown,hosts:string[]){
  if(typeof value!=="string")return;
  try{
    const url=new URL(value);
    if(url.protocol==="https:"&&!url.username&&!url.password&&hosts.includes(url.hostname))return url.href;
  }catch{}
}

async function get(url:string,signal:AbortSignal,request?:RequestInit){
  const fullSignal=AbortSignal.any([signal,AbortSignal.timeout(6500)]);
  const response=await fetch(url,{...request,signal:fullSignal,credentials:"omit",referrerPolicy:"no-referrer"});
  if(!response.ok)throw Error(`El catálogo respondió ${response.status}.`);
  return response.json();
}

export async function characterAvatars(kind:"anime"|"series",title:string,signal:AbortSignal):Promise<AvatarOption[]>{
  if(kind==="series"){
    const show=await get("https://api.tvmaze.com/singlesearch/shows?q="+encodeURIComponent(title),signal);
    if(!Number.isInteger(show.id))return [];
    const cast=await get(`https://api.tvmaze.com/shows/${show.id}/cast`,signal);
    return cast.slice(0,32).flatMap(({character}:any)=>{
      const image=allowedImage(character.image?.medium,["static.tvmaze.com"]);
      return image&&Number.isInteger(character.id)?[{key:"tvmaze:"+character.id,name:character.name,image,
        credit:"TVmaze",link:`https://www.tvmaze.com/characters/${character.id}`}]:[];
    });
  }
  try{
    const result=await get("https://graphql.anilist.co",signal,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({query:`query($title:String!){Media(search:$title,type:ANIME,isAdult:false){
        characters(page:1,perPage:24,sort:[ROLE,RELEVANCE]){nodes{id name{full} image{medium}}}}}`,
        variables:{title}})});
    const characters=result.data?.Media?.characters?.nodes;
    if(Array.isArray(characters)&&characters.length)return characters.flatMap((character:any)=>{
      const image=allowedImage(character.image?.medium,["s4.anilist.co","s3.anilist.co"]);
      return image&&Number.isInteger(character.id)?[{key:"anilist:"+character.id,name:character.name?.full||"Personaje",image,
        credit:"AniList",link:`https://anilist.co/character/${character.id}`}]:[];
    });
  }catch(error){if(signal.aborted)throw error;}
  const results=await get("https://api.jikan.moe/v4/anime?sfw=true&limit=4&q="+encodeURIComponent(title),signal);
  const anime=results.data?.find((item:any)=>Number.isInteger(item.mal_id));
  if(!anime)return [];
  const cast=await get(`https://api.jikan.moe/v4/anime/${anime.mal_id}/characters`,signal);
  return (cast.data||[]).slice(0,24).flatMap(({character}:any)=>{
    const image=allowedImage(character.images?.webp?.image_url||character.images?.jpg?.image_url,["cdn.myanimelist.net"]);
    return image&&Number.isInteger(character.mal_id)?[{key:"jikan:"+character.mal_id,name:character.name,image,
      credit:"Jikan / MyAnimeList",link:`https://myanimelist.net/character/${character.mal_id}`}]:[];
  });
}

export async function imageData(blob:Blob,width:number,height:number){
  if(!/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(blob.type)||!blob.size||blob.size>16*1024*1024)
    throw Error("Elige una imagen de hasta 16 MB.");
  const image=await createImageBitmap(blob);
  try{
    const canvas=document.createElement("canvas");
    canvas.width=width;canvas.height=height;
    const context=canvas.getContext("2d");
    if(!context)throw Error("No se pudo preparar la imagen.");
    const ratio=Math.min(image.width/width,image.height/height);
    const cropWidth=width*ratio,cropHeight=height*ratio;
    context.drawImage(image,(image.width-cropWidth)/2,(image.height-cropHeight)/2,cropWidth,cropHeight,0,0,width,height);
    return canvas.toDataURL("image/webp",.85);
  }finally{image.close();}
}
