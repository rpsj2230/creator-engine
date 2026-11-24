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
  // Start on it now rather than at the next timer tick.
  const { kickApp } = await import("@/lib/worker-dispatch");
  await kickApp("/api/cron/worker");
}

// Works through due jobs. Quota or provider trouble re-queues the job; a content
// problem fails it and tells the owner why.
// `hardStop` is when the calling job will be cut off: a post is only started
// when there is time to write and review it, and one under way stops revising
// in time to be saved.
const NEEDS_MS = 110_000;

export async function processQueue(limit = 2, hardStop?: number) {
  const admin = createAdminClient();
  const now = new Date();

  // Reclaim jobs left "running" by a run that stopped part way.
  await admin
    .from("generation_jobs")
    .update({ status: "queued" })
    .eq("status", "running")
    .lt("updated_at", new Date(now.getTime() - STALE_AFTER_MS).toISOString());

  const { data: jobs } = await admin
    .from("generation_jobs")
    .select("id, content_id, brand_id, attempts, brands(created_by, ai_paused, name)")
    .in("status", ["queued", "waiting"])
    .lte("next_attempt_at", now.toISOString())
    .order("next_attempt_at")
    .limit(limit);

  const results: { content: string; outcome: string }[] = [];
  for (const job of (jobs ?? []) as unknown as {
    id: string;
    content_id: string;
    brand_id: string;
    attempts: number;
    brands: { created_by: string; ai_paused: boolean; name: string } | { created_by: string; ai_paused: boolean; name: string }[] | null;
  }[]) {
    const brand = Array.isArray(job.brands) ? job.brands[0] : job.brands;
    if (!brand) {
      await admin.from("generation_jobs").update({ status: "failed", last_error: "The brand no longer exists." }).eq("id", job.id);
      results.push({ content: job.content_id, outcome: "failed" });
      continue;
    }
    if (brand.ai_paused) {
      await admin
        .from("generation_jobs")
        .update({ status: "waiting", next_attempt_at: new Date(now.getTime() + ONE_HOUR).toISOString(), last_error: "AI work is paused for this brand." })
        .eq("id", job.id);
      results.push({ content: job.content_id, outcome: "paused" });
      continue;
    }

    // Not enough time left for another post: it is taken up on the next run.
    if (hardStop !== undefined && hardStop - Date.now() < NEEDS_MS) break;

    const attempts = job.attempts + 1;
    await admin.from("generation_jobs").update({ status: "running", attempts, updated_at: new Date().toISOString() }).eq("id", job.id);
    const outcome = await produceForItem(job.content_id, brand.created_by, { deadline: hardStop });

    if (outcome.ok) {
      await admin.from("generation_jobs").update({ status: "done", last_error: null, updated_at: new Date().toISOString() }).eq("id", job.id);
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
          continue;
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
  }
  return results;
}
