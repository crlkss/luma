import { NextRequest, NextResponse } from "next/server";
import { localRequest } from "@/lib/security";
import { lookupPlaybackSegments } from "@/lib/playback-segment-sources";
import type { PlaybackSegments } from "@/lib/playback-segment-types";
import { skipQuery } from "@/lib/luma/sdk";

const cache = new Map<string, { expires: number; result: Promise<PlaybackSegments> }>();

export async function GET(request: NextRequest) {
  try { localRequest(request); } catch { return new Response(null, { status: 403 }); }
  const query = skipQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!query.success) return new Response(null, { status: 400 });

  const key = JSON.stringify(query.data);
  let cached = cache.get(key);
  if (!cached || cached.expires <= Date.now()) {
    cache.delete(key);
    if (cache.size >= 192) cache.delete(cache.keys().next().value!);
    const entry = { expires: Infinity, result: lookupPlaybackSegments(query.data) };
    cache.set(key, entry);
    entry.result.then(segments => {
      entry.expires = Date.now() + (Object.values(segments).some(items => items.length) ? 3600000 : 120000);
    }, () => { if (cache.get(key) === entry) cache.delete(key); });
    cached = entry;
  }

  return NextResponse.json(await cached.result);
}
