import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { daysLeftInMonth, shouldStart, type PacingDecision, type PacingItem } from "./render-pacing-core";

// Gathers what the video maker has waiting (voiceovers, videos, slide images,
// footage edits), when each post is due, and the minutes used, then decides
// whether to start a run now (render-pacing-core.ts).

export async function pacingDecision(admin: SupabaseClient, now = new Date()): Promise<PacingDecision & { waiting: number }> {
  const [{ waitingVoiceovers }, { waitingVideos }, { waitingFootage }, { MINUTES_ACTION, billed }, { githubMinutes }] = await Promise.all([
    import("./media/voice-queue"),
    import("./media/video-queue"),
    import("./media/footage-queue"),
    import("./github-minutes-core"),
    import("./github-minutes"),
  ]);
  const [voices, videos, footage, slides] = await Promise.all([
    waitingVoiceovers(admin, 40),
    waitingVideos(admin, 40, now),
    waitingFootage(admin, 20),
    admin.from("content_items").select("id").eq("slides_status", "pending").limit(40),
  ]);
  const ids = [...new Set([...voices.map((v) => v.id), ...videos.map((v) => v.id), ...footage.map((f) => f.id), ...((slides.data ?? []) as { id: string }[]).map((s) => s.id)])];
  if (ids.length === 0) return { start: false, reason: "nothing is waiting", urgent: false, waiting: 0 };

  // When each post is due: its earliest queued channel, else its planned day.
  const [{ data: items }, { data: jobs }] = await Promise.all([
    admin.from("content_items").select("id, proposed_date, updated_at").in("id", ids),
    admin.from("publish_jobs").select("content_id, scheduled_at").in("content_id", ids).in("status", ["queued", "publishing"]),
  ]);
  const firstJob = new Map<string, string>();
  for (const j of (jobs ?? []) as { content_id: string; scheduled_at: string }[]) {
    const cur = firstJob.get(j.content_id);
    if (!cur || j.scheduled_at < cur) firstJob.set(j.content_id, j.scheduled_at);
  }
  const pacingItems: PacingItem[] = ((items ?? []) as { id: string; proposed_date: string | null; updated_at: string }[]).map((i) => ({
    due: firstJob.get(i.id) ?? (i.proposed_date ? `${i.proposed_date}T00:00:00Z` : null),
    since: i.updated_at,
  }));

  // This month's and today's minutes, as the runs report them.
  let minutes = null;
  try {
    const usage = await githubMinutes(admin, now);
    const dayStart = `${now.toISOString().slice(0, 10)}T00:00:00Z`;
    const { data: today } = await admin.from("audit_logs").select("details").eq("action", MINUTES_ACTION).gte("created_at", dayStart).limit(500);
    const usedToday = ((today ?? []) as { details: { seconds?: number } | null }[]).reduce((s, r) => s + billed(Number(r.details?.seconds ?? 0)), 0);
    minutes = { usedMonth: usage.used, budget: usage.budget, usedToday, daysLeft: daysLeftInMonth(now) };
  } catch {
    // Without the count, only the batching rules apply.
  }
  return { ...shouldStart(pacingItems, minutes, now), waiting: ids.length };
}
