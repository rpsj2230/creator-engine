import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { produceForItem } from "./run";

const ONE_HOUR = 60 * 60 * 1000;
const STALE_AFTER_MS = 20 * 60 * 1000;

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
}

// Works through due jobs. Quota or provider trouble re-queues the job; a content
// problem fails it and tells the owner why.
export async function processQueue(limit = 2) {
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

    const attempts = job.attempts + 1;
    await admin.from("generation_jobs").update({ status: "running", attempts, updated_at: new Date().toISOString() }).eq("id", job.id);
    const outcome = await produceForItem(job.content_id, brand.created_by);

    if (outcome.ok) {
      await admin.from("generation_jobs").update({ status: "done", last_error: null, updated_at: new Date().toISOString() }).eq("id", job.id);
      results.push({ content: job.content_id, outcome: "done" });
    } else if (outcome.retryable && attempts < 30) {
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
