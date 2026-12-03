import {ready} from "@/lib/db";
import {secret} from "@/lib/runtime-env";
import {catalogHasTmdb} from "@/lib/tmdb";
import {gatewayStatus} from "@/lib/catalog-gateway";
import {localRequest} from "@/lib/luma/local-request";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    localRequest(req);
    await ready();
    const tmdb=await catalogHasTmdb();
    return Response.json({
      database: true,
      tmdb,
      tvdbConfigured: !!secret("TVDB_API_KEY").trim() || !!(await gatewayStatus()).tvdb,
      catalog: tmdb ? "TMDB" : "Cinemeta",
      region: secret("WATCH_REGION") || "MX",
      debrid: {
        realdebrid: !!secret("REAL_DEBRID_TOKEN"),
        alldebrid: !!secret("ALLDEBRID_TOKEN"),
      },
    },{headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    return Response.json({error:error instanceof Error?error.message:"Error inesperado"},{status:400});
  }
}
