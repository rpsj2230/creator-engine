import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand } from "@/lib/brand";
import { scheduleCsv, type ExportPost } from "@/lib/content/export";

// Downloads a month's posts as a CSV schedule, to plan or bulk-schedule in each
// platform's own tools. Row-level security scopes it to the active brand.
export async function GET(request: NextRequest) {
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const month = request.nextUrl.searchParams.get("month") || new Date().toISOString().slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return new NextResponse("Invalid month (use YYYY-MM)", { status: 400 });
  const start = `${month}-01`;
  const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); // first day of next month

  const { data, error } = await supabase
    .from("content_items")
    .select("id, title, status, proposed_date, platforms, caption, hashtags, video_asset_id")
    .eq("brand_id", brand.id)
    .gte("proposed_date", start)
    .lt("proposed_date", end)
    .order("proposed_date", { ascending: true });
  if (error) return new NextResponse(error.message, { status: 500 });

  const posts: ExportPost[] = (data ?? []).map((p) => ({
    id: p.id,
    title: p.title,
    status: p.status,
    proposed_date: p.proposed_date,
    platforms: p.platforms ?? [],
    caption: p.caption ?? "",
    hashtags: p.hashtags ?? [],
    hasVideo: Boolean(p.video_asset_id),
  }));

  const csv = scheduleCsv(posts, request.nextUrl.origin);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="schedule-${month}.csv"`,
    },
  });
}
