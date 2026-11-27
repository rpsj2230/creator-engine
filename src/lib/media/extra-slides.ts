import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EXTRA_SLIDES_ACTION, parseExtraSlides, type ExtraSlides } from "./extra-slides-core";

// The "Also make carousel slides" choice of each post (the latest one wins).
export async function readExtraSlides(db: SupabaseClient, ids: string[]): Promise<Map<string, ExtraSlides>> {
  const out = new Map<string, ExtraSlides>();
  if (ids.length === 0) return out;
  const { data } = await db.from("audit_logs").select("entity_id, details").eq("action", EXTRA_SLIDES_ACTION).in("entity_id", ids).order("id", { ascending: false }).limit(2000);
  for (const r of (data ?? []) as { entity_id: string; details: unknown }[]) if (!out.has(r.entity_id)) out.set(r.entity_id, parseExtraSlides(r.details));
  return out;
}

// Asks the worker to draw a video post's carousel slides (now, or again).
export async function queueExtraSlides(db: SupabaseClient, contentId: string): Promise<void> {
  try {
    await db.from("content_items").update({ slides_status: "pending", slides_error: null }).eq("id", contentId);
    const { startRenderWorker } = await import("@/lib/worker-dispatch");
    await startRenderWorker();
  } catch {
    // Best effort: the next build pass asks again.
  }
}
