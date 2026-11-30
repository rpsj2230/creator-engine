import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

// The video worker's written posts: {"answers": "<JSON text>"}. Each is
// checked by the rules and saved like a pasted batch answer.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const params = request.nextUrl.searchParams;
  let query = admin.from("brands").select("id").order("created_at").limit(1);
  const only = params.get("brand");
  if (only && /^[0-9a-f-]{36}$/i.test(only)) query = admin.from("brands").select("id").eq("id", only).limit(1);
  const { data: brands } = await query;
  const brand = (brands ?? [])[0] as { id: string } | undefined;
  if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { answers?: unknown } | null;
  const answers = typeof body?.answers === "string" ? body.answers : "";
  if (!answers.trim()) return NextResponse.json({ error: "No answers" }, { status: 400 });
  const { importAnswers } = await import("@/lib/content/batch");
  // "?by=session": scripts written in a build session, labelled as such;
  // with "&again=1" they replace a script not yet approved (a rewrite after
  // review). The GitHub worker never replaces a script.
  const session = params.get("by") === "session";
  const result = await importAnswers(admin, brand.id, answers.slice(0, 200_000), session ? "session" : "worker", { again: session && params.get("again") === "1" });
  // Only codes and outcomes go back to the worker (its log is public).
  return NextResponse.json({ written: result.written.map((w) => ({ id: w.id, status: w.status, score: w.score })), skipped: result.skipped.map((s) => s.split(":")[0]) });
}
