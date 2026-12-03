const operationPattern=/^[a-z0-9-]{1,64}$/i;

export function webDiagnostic(event:string,details:Record<string,unknown>){
  if(!process.connected||!process.send)return;
  try{process.send({streamSync:true,event,details},()=>{});}catch{}
}

export function diagnosticOperation(request:Request){
  const id=request.headers.get("x-prisma-operation")||"";
  return operationPattern.test(id)?id:undefined;
}
import {AsyncLocalStorage} from "node:async_hooks";

export const providerDiagnostics=new AsyncLocalStorage<{operationId?:string;origin:string}>();
