import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { MINUTES_ACTION } from "@/lib/github-minutes-core";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 15;

// A GitHub Actions run reports how long it took (scripts/report-minutes.sh),
// for the month's GitHub minutes on the System check. Each run is kept once.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { workflow?: unknown; seconds?: unknown; run?: unknown; attempt?: unknown } | null;
  const workflow = String(body?.workflow ?? "").replace(/[^\w.-]/g, "").slice(0, 40);
  const seconds = Number(body?.seconds);
  const run = String(body?.run ?? "").replace(/\D/g, "").slice(0, 20);
  const attempt = String(body?.attempt ?? "1").replace(/\D/g, "").slice(0, 3) || "1";
  if (!workflow || !Number.isFinite(seconds) || seconds < 0 || seconds > 6 * 3600) return NextResponse.json({ error: "Bad report" }, { status: 400 });
  const admin = createAdminClient();
  if (run) {
    const { data: seen } = await admin.from("audit_logs").select("id").eq("action", MINUTES_ACTION).contains("details", { run, attempt, workflow }).limit(1);
    if ((seen ?? []).length > 0) return NextResponse.json({ ok: true, duplicate: true });
  }
  const { error } = await admin.from("audit_logs").insert({ actor_type: "system", action: MINUTES_ACTION, details: { workflow, seconds: Math.round(seconds), run, attempt } });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
