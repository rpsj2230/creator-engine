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
import { failureLine, overduePosts, type FailedJob, type QueuedJob } from "../src/lib/social/publish-direct-core";
import { createAdminClient } from "../src/lib/supabase/admin";
import { checkPostVideo } from "./check-post-video";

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

// "Schedule the approved posts" (the owner's request while the app is down):
// every approved post without a posting time, dated from today to `until`,
// gets one on its own day, exactly as the app's Schedule button does
// (queuePublishing, "date": the day kept, a free time on it).
async function scheduleApproved(until: string): Promise<string[]> {
  const admin = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  const { data: posts } = await admin.from("content_items").select("id, brand_id, proposed_date").eq("status", "approved").gte("proposed_date", today).lte("proposed_date", until).order("proposed_date").limit(200);
  const list = (posts ?? []) as { id: string; brand_id: string; proposed_date: string }[];
  if (list.length === 0) return [];
  const { data: jobs } = await admin.from("publish_jobs").select("content_id").in("content_id", list.map((p) => p.id)).in("status", ["queued", "publishing", "published"]);
  const busy = new Set(((jobs ?? []) as { content_id: string }[]).map((j) => j.content_id));
  const out: string[] = [];
  for (const post of list.filter((p) => !busy.has(p.id))) {
    const result = await queuePublishing(admin, { id: post.brand_id }, post.id, "date").catch((error) => ({ ok: false as const, message: String(error) }));
    out.push(`${post.id.slice(0, 8)} (${post.proposed_date}): ${result.message}`);
  }
  return out;
}

// Two posts set for the very same minute: the later one in the list gets the
// next free time on its day (the Schedule button's own rule for a taken time).
async function separateClashes(): Promise<string[]> {
  const admin = createAdminClient();
  const { data } = await admin.from("publish_jobs").select("content_id, brand_id, scheduled_at").eq("status", "queued").gte("scheduled_at", new Date().toISOString()).order("scheduled_at").limit(1000);
  const firstAt = new Map<string, string>();
  const clashing: QueuedJob[] = [];
  const seen = new Set<string>();
  for (const job of (data ?? []) as QueuedJob[]) {
    if (seen.has(job.content_id)) continue;
    seen.add(job.content_id);
    const key = `${job.brand_id}:${job.scheduled_at.slice(0, 16)}`;
    const holder = firstAt.get(key);
    if (holder && holder !== job.content_id) clashing.push(job);
    else firstAt.set(key, job.content_id);
  }
  const out: string[] = [];
  for (const job of clashing) {
    const result = await queuePublishing(admin, { id: job.brand_id }, job.content_id, "date").catch((error) => ({ ok: false as const, message: String(error) }));
    out.push(`${job.content_id.slice(0, 8)} (was ${job.scheduled_at.slice(0, 16)}): ${result.message}`);
  }
  return out;
}

// The channels that could not be published since `since`, and why (the
// reason the app also shows on the post's page), for the run's log.
async function failuresSince(since: string): Promise<string[]> {
  const admin = createAdminClient();
  const { data } = await admin.from("publish_jobs").select("platform, content_id, error, updated_at").eq("status", "failed").gte("updated_at", since).order("updated_at").limit(50);
  return ((data ?? []) as FailedJob[]).map(failureLine);
}

async function main(): Promise<void> {
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    console.log(`Not set up: add ${missing.join(" and ")} as repository secrets. Nothing was published.`);
    return;
  }
  // "Check a post's video" from the Actions page: read only, publish nothing.
  // Up to three posts, separated by commas (one that went out, to compare).
  const checkPosts = (process.env.CHECK_POST ?? "").split(",").map((id) => id.trim().toLowerCase()).filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)).slice(0, 3);
  if (checkPosts.length > 0) {
    for (const id of checkPosts) for (const line of [...(await checkPostVideo(id)), ""]) console.log(line);
    return;
  }
  // "Explain failures" from the Actions page: list, publish nothing.
  const reportDays = Number(process.env.REPORT_FAILURES_DAYS ?? "");
  if (Number.isInteger(reportDays) && reportDays > 0) {
    const lines = await failuresSince(new Date(Date.now() - Math.min(reportDays, 30) * 86_400_000).toISOString());
    for (const line of lines) console.log(`Could not publish: ${line}`);
    console.log(lines.length === 0 ? `No channel failed in the last ${reportDays} day(s).` : `${lines.length} failed channel(s) in the last ${reportDays} day(s). Nothing was published by this run.`);
    return;
  }
  const runStarted = new Date().toISOString();
  // "Send a post again now" from the Actions page (the app's Schedule button
  // while the app is paused): only the channels that have not published it.
  const retryPost = (process.env.RETRY_POST ?? "").trim().toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(retryPost)) {
    const admin = createAdminClient();
    const { data: post } = await admin.from("content_items").select("brand_id").eq("id", retryPost).maybeSingle();
    const brandId = (post as { brand_id?: string } | null)?.brand_id;
    const result = brandId ? await queuePublishing(admin, { id: brandId }, retryPost, "now").catch((error) => ({ ok: false as const, message: String(error) })) : { ok: false as const, message: "No post with that id." };
    console.log(`Send again, post ${retryPost.slice(0, 8)}: ${result.message.split(" This page shows")[0]}`);
  }
  const moved = await spreadOverdue();
  for (const line of moved) console.log(`Moved to a new time: ${line}`);
  const until = process.env.SCHEDULE_APPROVED_UNTIL ?? "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(until)) {
    const scheduled = await scheduleApproved(until);
    for (const line of scheduled) console.log(`Scheduled: ${line}`);
    if (scheduled.length === 0) console.log(`No approved post without a posting time up to ${until}.`);
  }
  for (const line of await separateClashes()) console.log(`Moved off a taken time: ${line}`);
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
  if (failed > 0) for (const line of await failuresSince(runStarted).catch(() => [] as string[])) console.log(`::error::Could not publish: ${line}`);
  const dated = await datePublishedPosts().catch(() => 0);
  console.log(`Publishing from GitHub: ${published} published, ${failed} failed, ${attempted} attempted${dated ? `, ${dated} dated` : ""}.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Publishing from GitHub stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
