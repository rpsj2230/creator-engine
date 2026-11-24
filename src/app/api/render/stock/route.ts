import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { searchStockDetailed, stockReportLine } from "@/lib/media/stock";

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
