// Publishes the posts that are due, straight from a GitHub runner, with the
// same code the app uses: it reads the posts, their videos and the channel
// sign-ins from Supabase and Backblaze, and sends them to YouTube, Facebook
// and Instagram. It does not need the app on Vercel, so posts keep going out
// while the app is paused (Vercel's free allowance used up) or down.
//
// Run by .github/workflows/publish-direct.yml. A job already taken by the app
// (or by another run) is never sent twice: each one is claimed first. Posts
// that were due more than two hours ago (while nothing could publish) first
// move to the next free posting times, one each (publish-direct-core.ts).
//
//   NODE_OPTIONS=--conditions=react-server npx tsx scripts/publish-direct.ts
//
// The react-server condition lets the app's server-only modules load here.

import { datePublishedPosts, processPublishQueue } from "../src/lib/social/publish";
import { queuePublishing } from "../src/lib/social/queue-publishing";
import { overduePosts, type QueuedJob } from "../src/lib/social/publish-direct-core";
import { createAdminClient } from "../src/lib/supabase/admin";

// Posts that were due while nothing could publish move to the next free
// posting times, one each, instead of all going out at once.
async function spreadOverdue(): Promise<string[]> {
  const admin = createAdminClient();
  const { data } = await admin.from("publish_jobs").select("content_id, brand_id, scheduled_at").eq("status", "queued").lte("scheduled_at", new Date().toISOString()).limit(500);
  const moved: string[] = [];
  for (const post of overduePosts((data ?? []) as QueuedJob[], new Date())) {
    const result = await queuePublishing(admin, { id: post.brand_id }, post.content_id, "auto").catch((error) => ({ ok: false as const, message: String(error) }));
    moved.push(`${post.content_id.slice(0, 8)} (due ${post.scheduled_at.slice(0, 16)}): ${result.message}`);
  }
  return moved;
}

async function main(): Promise<void> {
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    console.log(`Not set up: add ${missing.join(" and ")} as repository secrets. Nothing was published.`);
    return;
  }
  const moved = await spreadOverdue();
  for (const line of moved) console.log(`Moved to a new time: ${line}`);
  const started = Date.now();
  let attempted = 0;
  let published = 0;
  let failed = 0;
  // A few posts per round, while the run has time (a job lasts up to 15 minutes).
  for (let round = 0; round < 5 && Date.now() - started < 10 * 60_000; round++) {
    const r = await processPublishQueue(3);
    attempted += r.attempted;
    published += r.published;
    failed += r.failed;
    if (r.attempted === 0) break;
  }
  const dated = await datePublishedPosts().catch(() => 0);
  console.log(`Publishing from GitHub: ${published} published, ${failed} failed, ${attempted} attempted${dated ? `, ${dated} dated` : ""}.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Publishing from GitHub stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
