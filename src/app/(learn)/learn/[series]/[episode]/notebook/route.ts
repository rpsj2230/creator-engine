import { NextResponse, type NextRequest } from "next/server";
import { notebookFile } from "@/lib/content/course-companion-core";
import { episodePage } from "@/lib/content/course-public";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// The episode's code as a notebook to open in Google Colab (File, Upload
// notebook). Only for episodes already out on YouTube.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ series: string; episode: string }> }) {
  const { series, episode } = await params;
  if (!adminConfigured()) return NextResponse.json({ error: "Not available" }, { status: 503 });
  const page = await episodePage(createAdminClient(), series, Number(episode)).catch(() => null);
  if (!page?.companion?.code) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = notebookFile({ title: page.published.title, outcome: page.lesson?.outcome ?? "follow along with the episode", steps: page.companion.steps, code: page.companion.code, link: page.published.videoUrl ?? undefined });
  const name = `${page.series.key}-episode-${String(page.episode).padStart(2, "0")}.ipynb`;
  return new NextResponse(body, { headers: { "content-type": "application/x-ipynb+json; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "public, max-age=300" } });
}
