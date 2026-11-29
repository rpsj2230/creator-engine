import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { checkConnections } from "@/lib/social/health";
import { datePublishedPosts, processPublishQueue } from "@/lib/social/publish";

export const maxDuration = 300;

// Publishes posts whose scheduled time has arrived to their connected accounts.
// Called on a schedule by the publisher workflow.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "publish", request);
  const admin = createAdminClient();
  // A few times a day: warn before Google ends a sign-in, and notice one that
  // has ended, so it is known before a post is due rather than after.
  let connections = null;
  try {
    connections = await checkConnections(admin);
  } catch {
    // The check is a courtesy; publishing goes on without it.
  }
  const results = await processPublishQueue(3);
  let dated = 0;
  try {
    dated = await datePublishedPosts(admin);
  } catch {
    // Dating old posts is tidying; it never stops publishing.
  }
  // How the published videos are doing (YouTube and Instagram), for the
  // planners and writers to learn from. At most twice a day per post.
  let learned = null;
  try {
    const { collectResults } = await import("@/lib/social/results");
    learned = await collectResults(admin, { deadlineMs: 40_000 });
  } catch {
    // Reading results never stops publishing.
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), ...results, dated, connections, learned });
}
