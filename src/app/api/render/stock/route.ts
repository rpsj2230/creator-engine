import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { coverrVideoSearchUrl, parseCoverrVideos, parsePexelsVideos, parsePixabayVideos, pexelsVideoSearchUrl, pixabayVideoSearchUrl, searchStockDetailed, stockReportLine, type StockVideo } from "@/lib/media/stock";

export const maxDuration = 60;

// Searches the free photo libraries for the video worker. The keys for Pexels
// and Pixabay stay on this server (PEXELS_API_KEY, PIXABAY_API_KEY in Vercel),
// and every library's answer is kept for a day, as Pixabay asks, so the small
// set of searches the videos use rarely reaches a library twice. The worker
// downloads the photographs itself.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const query = (request.nextUrl.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (query.length < 2) return NextResponse.json({ error: "Missing q" }, { status: 400 });
  // Stock video clips for scenes that show something real, from every library
  // with a key here: Pexels (keys already issued), Pixabay, then Coverr.
  // Each answer is kept for a day, as Pixabay requires.
  if (request.nextUrl.searchParams.get("type") === "video") {
    const asks: Promise<StockVideo[]>[] = [];
    const get = async (url: string, headers: Record<string, string>, parse: (json: unknown) => StockVideo[], name: string) => {
      const res = await fetch(url, { headers, next: { revalidate: 86_400 } }).catch(() => null);
      const found = res?.ok ? parse(await res.json().catch(() => null)) : [];
      console.log(`stock video search "${query}" on ${name}: ${found.length} clip(s)${res && !res.ok ? ` (HTTP ${res.status})` : ""}`);
      return found;
    };
    if (process.env.PEXELS_API_KEY) asks.push(get(pexelsVideoSearchUrl(query), { Authorization: process.env.PEXELS_API_KEY }, parsePexelsVideos, "Pexels"));
    if (process.env.PIXABAY_API_KEY) asks.push(get(pixabayVideoSearchUrl(query, process.env.PIXABAY_API_KEY), {}, parsePixabayVideos, "Pixabay"));
    if (process.env.COVERR_API_KEY) asks.push(get(coverrVideoSearchUrl(query), { "x-api-key": process.env.COVERR_API_KEY }, parseCoverrVideos, "Coverr"));
    if (asks.length === 0) return NextResponse.json({ videos: [], note: "No stock video key on the server (PIXABAY_API_KEY, COVERR_API_KEY or PEXELS_API_KEY)" });
    const videos = (await Promise.all(asks)).flat();
    return NextResponse.json({ videos }, { headers: { "Cache-Control": "no-store" } });
  }
  const result = await searchStockDetailed(query, {
    pexelsKey: process.env.PEXELS_API_KEY || undefined,
    pixabayKey: process.env.PIXABAY_API_KEY || undefined,
    openverse: process.env.STOCK_PHOTOS !== "off",
    wikimedia: process.env.STOCK_PHOTOS !== "off",
    init: () => ({ next: { revalidate: 86_400 } }),
  });
  console.log(`stock search "${query}": ${stockReportLine(result.reports)}`);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
