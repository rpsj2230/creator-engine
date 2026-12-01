import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { COVERR_CACHE_DAY, coverrCacheDay, coverrDownloadUrl, coverrVideoSearchUrl, coverrVideoUrl, parseCoverrVideos, parsePexelsVideos, parsePixabayVideos, byShape, pexelsVideoSearchUrl, pixabayVideoSearchUrl, searchStockDetailed, stockReportLine, type StockVideo } from "@/lib/media/stock";

export const maxDuration = 60;

// Searches the free photo libraries for the video worker. The keys for Pexels
// and Pixabay stay on this server (PEXELS_API_KEY, PIXABAY_API_KEY in Vercel),
// and every library's answer is kept for a day, as Pixabay asks, so the small
// set of searches the videos use rarely reaches a library twice. The worker
// downloads the photographs itself.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // type=track: a Coverr clip was used in a video; Coverr asks to be told.
  if (request.nextUrl.searchParams.get("type") === "track") {
    const url = coverrDownloadUrl(request.nextUrl.searchParams.get("id") ?? "");
    if (!url || !process.env.COVERR_API_KEY) return NextResponse.json({ ok: false });
    const res = await fetch(url, { method: "PATCH", headers: { "x-api-key": process.env.COVERR_API_KEY }, cache: "no-store" }).catch(() => null);
    return NextResponse.json({ ok: Boolean(res?.ok) });
  }
  // type=clip: today's address of a Coverr clip from the clip library (its
  // links change daily), kept for the day.
  if (request.nextUrl.searchParams.get("type") === "clip") {
    const url = coverrVideoUrl(request.nextUrl.searchParams.get("id") ?? "");
    if (!url || !process.env.COVERR_API_KEY) return NextResponse.json({ url: "" });
    const res = await fetch(url, { headers: { "x-api-key": process.env.COVERR_API_KEY, [COVERR_CACHE_DAY]: coverrCacheDay() }, next: { revalidate: 86_400 } }).catch(() => null);
    const clip = res?.ok ? parseCoverrVideos({ hits: [await res.json().catch(() => null)] })[0] : undefined;
    return NextResponse.json({ url: clip?.url ?? "" }, { headers: { "Cache-Control": "no-store" } });
  }
  const query = (request.nextUrl.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (query.length < 2) return NextResponse.json({ error: "Missing q" }, { status: 400 });
  // shape=wide: for a landscape frame (a long YouTube video).
  const wide = request.nextUrl.searchParams.get("shape") === "wide";
  // Stock video clips for scenes that show something real, from every library
  // with a key here: Pexels (keys already issued), Pixabay, then Coverr.
  // Each answer is kept for a day, as Pixabay requires.
  if (request.nextUrl.searchParams.get("type") === "video") {
    const asks: Promise<StockVideo[]>[] = [];
    const get = async (url: string, headers: Record<string, string>, parse: (json: unknown) => StockVideo[], name: string): Promise<{ found: StockVideo[]; status: number }> => {
      const res = await fetch(url, { headers, next: { revalidate: 86_400 } }).catch(() => null);
      const found = res?.ok ? parse(await res.json().catch(() => null)) : [];
      console.log(`stock video search "${query}" on ${name}: ${found.length} clip(s)${res && !res.ok ? ` (HTTP ${res.status})` : ""}`);
      return { found, status: res?.status ?? 0 };
    };
    const clips = (p: Promise<{ found: StockVideo[] }>) => p.then((r) => r.found);
    if (process.env.PEXELS_API_KEY) asks.push(clips(get(pexelsVideoSearchUrl(query, wide), { Authorization: process.env.PEXELS_API_KEY }, (json) => parsePexelsVideos(json, wide), "Pexels")));
    if (process.env.PIXABAY_API_KEY) asks.push(clips(get(pixabayVideoSearchUrl(query, process.env.PIXABAY_API_KEY), {}, (json) => parsePixabayVideos(json, wide), "Pixabay")));
    if (process.env.COVERR_API_KEY) {
      // Kept for the day only (its file addresses change at midnight UTC);
      // asked once more without the filter only if Coverr refuses the filter.
      const headers = { "x-api-key": process.env.COVERR_API_KEY, [COVERR_CACHE_DAY]: coverrCacheDay() };
      const parse = (json: unknown) => parseCoverrVideos(json, wide);
      asks.push(get(coverrVideoSearchUrl(query), headers, parse, "Coverr").then(async (r) => (r.status === 400 ? (await get(coverrVideoSearchUrl(query, { filter: false }), headers, parse, "Coverr (unfiltered)")).found : r.found)));
    }
    if (asks.length === 0) return NextResponse.json({ videos: [], note: "No stock video key on the server (PIXABAY_API_KEY, COVERR_API_KEY or PEXELS_API_KEY)" });
    const videos = byShape((await Promise.all(asks)).flat(), wide);
    return NextResponse.json({ videos }, { headers: { "Cache-Control": "no-store" } });
  }
  const result = await searchStockDetailed(query, {
    pexelsKey: process.env.PEXELS_API_KEY || undefined,
    pixabayKey: process.env.PIXABAY_API_KEY || undefined,
    openverse: process.env.STOCK_PHOTOS !== "off",
    wikimedia: process.env.STOCK_PHOTOS !== "off",
    init: () => ({ next: { revalidate: 86_400 } }),
    wide,
  });
  console.log(`stock search "${query}": ${stockReportLine(result.reports)}`);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
