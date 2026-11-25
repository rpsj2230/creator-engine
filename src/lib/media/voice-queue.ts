import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WORKER_VOICE_NOTE } from "./voice-note";

// Voiceovers the render worker records with the built-in open-source voice.
//
// The app first tries an online voice (Azure when it is set up). When none
// answers, the post is left "voicing" with this note, and the worker records
// it: free, with no account, and not dependent on any outside service.

// A claimed voiceover that never reported back (the run was cut short) is
// offered again after this long.
const STUCK_MINUTES = 20;

export type VoiceWork = { id: string; brand_id: string; language: string | null; script: string | null; render_status: string; format?: string | null; render_error?: string | null };

// The posts waiting for the worker's voice, oldest first:
//   1. handed over by the app (the note above);
//   2. left "failed" by an online voice before the hand-over existed;
//   3. claimed by a worker that never finished.
export async function waitingVoiceovers(admin: SupabaseClient, limit = 10): Promise<VoiceWork[]> {
  const base = () => admin.from("content_items").select("id, brand_id, language, script, render_status, format, render_error").neq("status", "published").order("updated_at", { ascending: true }).limit(limit);
  const stuckBefore = new Date(Date.now() - STUCK_MINUTES * 60_000).toISOString();
  const [queued, legacy, stuck, stuckRetry] = await Promise.all([
    // Handed over by the app. This includes a post that already has a voice
    // and is being recorded again, so an existing voiceover does not exclude it.
    // Includes one being tried again after a network failure ("… [try 2]").
    base().eq("render_status", "voicing").ilike("render_error", `${WORKER_VOICE_NOTE}%`),
    base().eq("render_status", "failed").is("voiceover_asset_id", null).ilike("render_error", "Voice generation failed%"),
    base().eq("render_status", "voicing").is("render_error", null).lt("updated_at", stuckBefore),
    // A retry claimed by a worker that never finished (its note is "[try n]").
    base().eq("render_status", "voicing").like("render_error", "[try %").lt("updated_at", stuckBefore),
  ]);
  const seen = new Set<string>();
  const rows: VoiceWork[] = [];
  for (const row of [...(queued.data ?? []), ...(legacy.data ?? []), ...(stuck.data ?? []), ...(stuckRetry.data ?? [])] as VoiceWork[]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  return rows.slice(0, limit);
}

// Hands a post to the worker's voice and starts the worker.
export async function queueWorkerVoice(admin: SupabaseClient, contentId: string): Promise<void> {
  await admin.from("content_items").update({ render_status: "voicing", render_error: WORKER_VOICE_NOTE }).eq("id", contentId);
  const { startRenderWorker } = await import("@/lib/worker-dispatch");
  await startRenderWorker();
}
