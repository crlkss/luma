import { ownsBackend } from "@/lib/luma/desktop-control";
import { localRequest } from "@/lib/luma/local-request";

export const runtime = "nodejs";

export function GET(request: Request) {
  try { localRequest(request); }
  catch { return new Response(null,{status:403}); }
  if (!ownsBackend(request)) return new Response(null,{status:403});
  return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
}
