import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { checkConnections } from "@/lib/social/health";
import { datePublishedPosts, processPublishQueue } from "@/lib/social/publish";
import { dueUpkeep, type UpkeepTask } from "@/lib/upkeep-core";
import { readUpkeep, saveUpkeep } from "@/lib/upkeep";

export const maxDuration = 300;

// Publishes posts whose scheduled time has arrived to their connected accounts.
// Called by the database timer when a post is due (and every few hours), and
// by the publisher workflow. The checks around publishing run only as often
// as useful (upkeep-core.ts), to keep the computing time small.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "publish", request);
  const admin = createAdminClient();
  const upkeepRecord = await readUpkeep(admin).catch(() => null);
  const due = upkeepRecord ? dueUpkeep(upkeepRecord.log, new Date(), ["connections", "dated", "results"]) : new Set<UpkeepTask>(["connections", "dated", "results"]);
  const ran = [...due];
  // A few times a day: warn before Google ends a sign-in, and notice one that
  // has ended, so it is known before a post is due rather than after.
  let connections = null;
  if (due.has("connections")) {
    try {
      connections = await checkConnections(admin);
    } catch {
      // The check is a courtesy; publishing goes on without it.
    }
  }
  const results = await processPublishQueue(3);
  let dated = 0;
  if (due.has("dated")) {
    try {
      dated = await datePublishedPosts(admin);
    } catch {
      // Dating old posts is tidying; it never stops publishing.
    }
  }
  // How the published videos are doing (YouTube and Instagram), for the
  // planners and writers to learn from. At most twice a day per post.
  let learned = null;
  if (due.has("results")) {
    try {
      const { collectResults } = await import("@/lib/social/results");
      learned = await collectResults(admin, { deadlineMs: 40_000 });
    } catch {
      // Reading results never stops publishing.
    }
  }
  if (upkeepRecord) await saveUpkeep(admin, upkeepRecord, ran).catch(() => undefined);
  return NextResponse.json({ ran_at: new Date().toISOString(), ...results, dated, connections, learned, upkeep: ran });
}
