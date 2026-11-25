import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 120;

// For the open model on the video worker: the English posts due within a
// week that still have no words (not held by the owner for a chat batch),
// each as a short prompt, with the brand guide to send before it.
// ?limit=8&days=7; &force=1 also when the worker is not switched on in
// Settings (for a test run).
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const params = request.nextUrl.searchParams;
  let query = admin.from("brands").select("id, name").order("created_at").limit(1);
  const only = params.get("brand");
  if (only && /^[0-9a-f-]{36}$/i.test(only)) query = admin.from("brands").select("id, name").eq("id", only).limit(1);
  const { data: brands } = await query;
  const brand = (brands ?? [])[0] as { id: string; name: string } | undefined;
  if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });

  const { claimedIds, postsToWrite, readWritingMode, workerPrompts } = await import("@/lib/content/batch");
  const mode = await readWritingMode(admin, brand.id);
  if (!mode.worker && params.get("force") !== "1") return NextResponse.json({ posts: [], reason: "The video worker is not switched on to write posts (Settings → How posts are written)." });
  const limit = Math.min(30, Math.max(1, Number(params.get("limit")) || 8));
  const days = Math.min(31, Math.max(1, Number(params.get("days")) || 7));
  const today = new Date().toISOString().slice(0, 10);
  const to = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const posts = await postsToWrite(admin, brand, { from: today, to, undated: false }, { limit, formats: ["short_video", "carousel", "text", "image"], languages: ["English"], except: await claimedIds(admin, brand.id) });
  if (posts.length === 0) return NextResponse.json({ posts: [], reason: "No English post due in this period is waiting for words." });
  const out = await workerPrompts(admin, brand, posts, today);
  return NextResponse.json(out);
}
