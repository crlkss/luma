import {localRequest,providerJson} from "@/lib/security";
import {subsenseItems,subsenseOrigin,subsenseRequest} from "@/lib/luma/subsense";

export const runtime="nodejs";

export async function GET(request:Request) {
  try{
    localRequest(request);
    const params=new URL(request.url).searchParams;
    const address=subsenseRequest(params.get("imdb")??"",params.get("season")??undefined,params.get("episode")??undefined);
    if(!address)return Response.json({items:[]});
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(4500)]);
    const items=subsenseItems(await providerJson(address,signal,subsenseOrigin));
    return Response.json({items},{headers:{"Cache-Control":"no-store"}});
  }catch{return Response.json({items:[]},{status:502});}
}
