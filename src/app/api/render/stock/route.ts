import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { parsePexelsVideos, pexelsVideoSearchUrl, searchStockDetailed, stockReportLine } from "@/lib/media/stock";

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
  // Stock video clips (Pexels), for scenes that show something real.
  if (request.nextUrl.searchParams.get("type") === "video") {
    const key = process.env.PEXELS_API_KEY;
    if (!key) return NextResponse.json({ videos: [], note: "No PEXELS_API_KEY on the server" });
    const res = await fetch(pexelsVideoSearchUrl(query), { headers: { Authorization: key }, next: { revalidate: 86_400 } }).catch(() => null);
    const videos = res?.ok ? parsePexelsVideos(await res.json().catch(() => null)) : [];
    console.log(`stock video search "${query}": ${videos.length} clip(s)${res && !res.ok ? ` (HTTP ${res.status})` : ""}`);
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
