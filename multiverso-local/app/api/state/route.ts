import {randomUUID} from "node:crypto";
import {list,put} from "@/lib/db";
import {getProviders} from "@/lib/default-providers";
import {selectProviderProfile,withProviderScope} from "@/lib/provider-accounts";
import {cloudProfileFlags,decorateProfiles,hasCloudLink,importedProfile} from "@/lib/profile-cloud";
import {localRequest} from "@/lib/luma/local-request";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    localRequest(req);
    const p = new URL(req.url).searchParams;
    let profiles = await decorateProfiles();
    if (!profiles.length) {
      const firstRun = !(await list("profiles")).length;
      const id = importedProfile("default") ? randomUUID() : "default";
      await put("profiles", id, { id, name: "Mi perfil", color: "#607de5" });
      if(firstRun)await put("setup-guide","welcome",{seen:false});
      profiles = await decorateProfiles();
    }
    const requested = p.get("profile") || "default";
    const candidate = importedProfile(requested) || requested;
    const profile = profiles.find(entry=>entry.id===candidate)?.id || profiles[0].id;
    const { needsPin } = cloudProfileFlags(profile);
    selectProviderProfile(profile,needsPin);
    return Response.json({
      profiles,
      setupPending: !hasCloudLink() && (await list<{seen:boolean}>("setup-guide"))[0]?.seen === false,
      profileId: profile,
      familyLinked: hasCloudLink(),
      needsPin,
      providers: await withProviderScope(profile,getProviders),
      library: await list("library"),
      progress: needsPin ? [] : await list(`progress:${profile}`),
      watchlist: needsPin ? [] : await list(`watchlist:${profile}`),
      watchnotes: needsPin ? [] : await list(`watchnotes:${profile}`),
    },{headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    return Response.json({error:error instanceof Error?error.message:"Error inesperado"},{status:400});
  }
}
