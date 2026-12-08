import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { produceForItem } from "./run";
import { tryStandIn } from "./standin";

const ONE_HOUR = 60 * 60 * 1000;
const STALE_AFTER_MS = 20 * 60 * 1000;
// After this many failed tries for lack of AI, a slot that is about to be empty
// is filled with a stand-in that needs no model (see standin.ts).
const STAND_IN_AFTER_ATTEMPTS = 3;

// Next try: within the hour for the first few attempts, then at 00:30 UTC the
// next day, when free quotas have reset.
export function retryAt(attempts: number, now: Date): Date {
  if (attempts <= 6) return new Date(now.getTime() + ONE_HOUR);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 30));
}

// Queues posts for writing. Re-queuing an existing job starts it afresh.
export async function enqueue(supabase: SupabaseClient, brandId: string, contentIds: string[]): Promise<void> {
  if (contentIds.length === 0) return;
  const now = new Date().toISOString();
  await supabase.from("generation_jobs").upsert(
    contentIds.map((content_id) => ({
      brand_id: brandId,
      content_id,
      status: "queued",
      attempts: 0,
      next_attempt_at: now,
      last_error: null,
      updated_at: now,
    })),
    { onConflict: "content_id" },
  );
  // Start on it now rather than at the next timer tick ("asked": the owner
  // started it, so it is written even in the CPU guard's slow mode).
  const { kickApp } = await import("@/lib/worker-dispatch");
  await kickApp("/api/cron/worker?asked=1");
}

// Works through due jobs. Quota or provider trouble re-queues the job; a content
// problem fails it and tells the owner why.
// `hardStop` is when the calling job will be cut off: a post is only started
// when there is time to write and review it, and one under way stops revising
// in time to be saved.
const NEEDS_MS = 110_000;

// Posts written at the same time in one run. Each spends most of its time
// waiting for a model to answer, so several overlap well.
export const WRITE_AT_ONCE = 4;

type DueJob = {
  id: string;
  content_id: string;
  brand_id: string;
  attempts: number;
  brands: { created_by: string; ai_paused: boolean; name: string } | { created_by: string; ai_paused: boolean; name: string }[] | null;
  content_items: { proposed_date: string | null; campaign_id?: string | null } | { proposed_date: string | null; campaign_id?: string | null }[] | null;
};

// The posts due for writing, the soonest publishing date first (a post with
// no date after the dated ones), so the next few days are ready first.
export async function dueJobs(admin: SupabaseClient, limit: number, now = new Date()): Promise<DueJob[]> {
  const { data } = await admin
    .from("generation_jobs")
    .select("id, content_id, brand_id, attempts, brands(created_by, ai_paused, name), content_items(proposed_date, campaign_id)")
    .in("status", ["queued", "waiting"])
    .lte("next_attempt_at", now.toISOString())
    .order("next_attempt_at")
    .limit(200);
  const dateOf = (job: DueJob) => (Array.isArray(job.content_items) ? job.content_items[0] : job.content_items)?.proposed_date ?? "9999-12-31";
  return ((data ?? []) as unknown as DueJob[]).sort((a, b) => dateOf(a).localeCompare(dateOf(b))).slice(0, limit);
}

export async function processQueue(limit = 2, hardStop?: number, opts: { atOnce?: number } = {}) {
  const admin = createAdminClient();
  const now = new Date();

  // Reclaim jobs left "running" by a run that stopped part way.
  await admin
    .from("generation_jobs")
    .update({ status: "queued" })
    .eq("status", "running")
    .lt("updated_at", new Date(now.getTime() - STALE_AFTER_MS).toISOString());

  const jobs = await dueJobs(admin, limit, now);
  const results: { content: string; outcome: string }[] = [];
  // Writing batches (Settings → How posts are written): posts left for a
  // batch, or copied into a chat app by the owner, wait here.
  const { holdForBatch } = await import("./batch-core");
  const { claimedIds, readWritingMode } = await import("./batch");
  const today = now.toISOString().slice(0, 10);
  const { readCampaignWriting } = await import("@/lib/campaigns/writing");
  const batchState = new Map<string, Promise<{ mode: Awaited<ReturnType<typeof readWritingMode>>; claimed: Set<string>; chat: Map<string, string> }>>();
  const stateFor = (brandId: string) => {
    let state = batchState.get(brandId);
    if (!state) {
      state = Promise.all([readWritingMode(admin, brandId), claimedIds(admin, brandId), readCampaignWriting(admin, brandId)]).then(([mode, claimed, chat]) => ({ mode, claimed, chat }));
      batchState.set(brandId, state);
    }
    return state;
  };

  // One post, start to finish.
  const work = async (job: DueJob): Promise<void> => {
    const brand = Array.isArray(job.brands) ? job.brands[0] : job.brands;
    if (!brand) {
      await admin.from("generation_jobs").update({ status: "failed", last_error: "The brand no longer exists." }).eq("id", job.id);
      results.push({ content: job.content_id, outcome: "failed" });
      return;
    }
    if (brand.ai_paused) {
      await admin
        .from("generation_jobs")
        .update({ status: "waiting", next_attempt_at: new Date(now.getTime() + ONE_HOUR).toISOString(), last_error: "AI work is paused for this brand." })
        .eq("id", job.id);
      results.push({ content: job.content_id, outcome: "paused" });
      return;
    }

    const batch = await stateFor(job.brand_id).catch(() => null);
    const content = Array.isArray(job.content_items) ? job.content_items[0] : job.content_items;
    const date = content?.proposed_date ?? null;
    // A campaign written in a chat app waits for its batch, as in batch mode.
    const chatCampaign = Boolean(content?.campaign_id && batch?.chat.get(content.campaign_id) === "chat");
    if (batch && holdForBatch(chatCampaign ? { ...batch.mode, mode: "batch" } : batch.mode, date, today, batch.claimed.has(job.content_id))) {
      await admin
        .from("generation_jobs")
        .update({ status: "waiting", next_attempt_at: new Date(now.getTime() + 6 * ONE_HOUR).toISOString(), last_error: "Waiting for you to write it with ChatGPT (Needs me → Scripts, or Rewrites, to get from ChatGPT)." })
        .eq("id", job.id);
      results.push({ content: job.content_id, outcome: "left for a writing batch" });
      return;
    }

    // Claimed only if no other run took it first: runs can overlap now.
    const attempts = job.attempts + 1;
    const { data: claimed } = await admin
      .from("generation_jobs")
      .update({ status: "running", attempts, updated_at: new Date().toISOString() })
      .eq("id", job.id)
      .in("status", ["queued", "waiting"])
      .select("id")
      .maybeSingle();
    if (!claimed) return;
    const outcome = await produceForItem(job.content_id, brand.created_by, { deadline: hardStop });

    if (outcome.ok) {
      // Only if it is still this run's: a post queued again while it was being
      // written (for example to be rewritten with a new angle) stays queued.
      await admin.from("generation_jobs").update({ status: "done", last_error: null, updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "running");
      results.push({ content: job.content_id, outcome: "done" });
    } else if (outcome.retryable && attempts < 30) {
      // No AI right now. If the slot is close, prepare a stand-in rather than
      // leave the calendar empty; otherwise keep waiting for a model.
      if (attempts >= STAND_IN_AFTER_ATTEMPTS) {
        const standIn = await tryStandIn(job.content_id, brand.created_by);
        if (standIn.used) {
          await admin
            .from("generation_jobs")
            .update({ status: "done", last_error: "No AI was available; an evergreen stand-in was prepared.", updated_at: new Date().toISOString() })
            .eq("id", job.id);
          results.push({ content: job.content_id, outcome: "stand-in prepared without AI" });
          return;
        }
      }
      await admin
        .from("generation_jobs")
        .update({
          status: "waiting",
          last_error: outcome.message.slice(0, 500),
          next_attempt_at: retryAt(attempts, now).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      results.push({ content: job.content_id, outcome: "waiting for free AI quota" });
    } else {
      await admin
        .from("generation_jobs")
        .update({ status: "failed", last_error: outcome.message.slice(0, 500), updated_at: new Date().toISOString() })
        .eq("id", job.id);
      await admin.from("notifications").insert({
        brand_id: job.brand_id,
        type: "generation",
        severity: "warning",
        title: "A post could not be written",
        body: outcome.message.slice(0, 500),
        link: `/content/${job.content_id}`,
      });
      results.push({ content: job.content_id, outcome: "failed" });
    }
  };

  // Up to `atOnce` posts at the same time; a new one is only started while
  // there is still time to write and review it before the run is cut off.
  const queue = [...jobs];
  const lane = async (): Promise<void> => {
    for (;;) {
      if (hardStop !== undefined && hardStop - Date.now() < NEEDS_MS) return;
      const job = queue.shift();
      if (!job) return;
      try {
        await work(job);
      } catch (error) {
        results.push({ content: job.content_id, outcome: `error: ${error instanceof Error ? error.message : "failed"}` });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.atOnce ?? 1, jobs.length)) }, () => lane()));
  return results;
}
