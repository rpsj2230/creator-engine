import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanContext, footageMode, type FootageBrief } from "./footage-narration";
import { FOOTAGE_NOTE } from "./voice-note";

// Posts whose video is to be edited from the owner's own footage. The footage
// is attached to the post with this role; the post waits for the worker with
// the note above, exactly as a voiceover waits for the worker's voice.
export const FOOTAGE_ROLE = "footage";

// A claimed edit that never reported back is offered again after this long.
const STUCK_MINUTES = 30;

export type FootageWork = { id: string; brand_id: string; title: string; language: string | null; render_status: string };

export async function waitingFootage(admin: SupabaseClient, limit = 5): Promise<FootageWork[]> {
  const { data } = await admin
    .from("content_items")
    .select("id, brand_id, title, language, render_status")
    .eq("render_status", "voicing")
    .eq("render_error", FOOTAGE_NOTE)
    .neq("status", "published")
    .order("updated_at", { ascending: true })
    .limit(limit);
  return (data ?? []) as FootageWork[];
}

// The footage a post is to be edited from, if it has any.
export async function footageSource(admin: SupabaseClient, contentId: string): Promise<{ id: string; title: string } | null> {
  const { data } = await admin.from("content_assets").select("media_assets!inner(id, title, kind)").eq("content_id", contentId).eq("role", FOOTAGE_ROLE).limit(1);
  const row = data?.[0] as { media_assets: { id: string; title: string; kind: string } | { id: string; title: string; kind: string }[] | null } | undefined;
  const asset = Array.isArray(row?.media_assets) ? row?.media_assets[0] : row?.media_assets;
  return asset && asset.kind === "video" ? { id: asset.id, title: asset.title } : null;
}

// Hands a post to the worker for editing and starts the worker.
export async function queueFootage(admin: SupabaseClient, contentId: string): Promise<void> {
  await admin.from("content_items").update({ render_status: "voicing", render_error: FOOTAGE_NOTE }).eq("id", contentId);
  const { startRenderWorker } = await import("@/lib/worker-dispatch");
  // The owner asked for this short from their own footage: started at once.
  await startRenderWorker({ now: true });
}

// Edits that were claimed but never finished (the run was cut short) go back
// in the queue. Only posts with footage attached are touched.
export async function requeueStuckFootage(admin: SupabaseClient): Promise<number> {
  const before = new Date(Date.now() - STUCK_MINUTES * 60_000).toISOString();
  const { data } = await admin.from("content_items").select("id, content_assets!inner(role)").eq("render_status", "rendering").eq("content_assets.role", FOOTAGE_ROLE).is("video_asset_id", null).lt("updated_at", before).limit(10);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length > 0) await admin.from("content_items").update({ render_status: "voicing", render_error: FOOTAGE_NOTE }).in("id", ids);
  return ids.length;
}

// How the owner asked for a piece of footage to be edited, and what they said
// about it. Kept in the audit log against the post, so it is still there when
// the video is built again.
const BRIEF_ACTION = "footage.brief";

export async function saveFootageBrief(admin: SupabaseClient, opts: { brandId: string; userId: string | null; contentId: string; brief: FootageBrief }): Promise<void> {
  await admin.from("audit_logs").insert({
    brand_id: opts.brandId,
    actor_id: opts.userId,
    actor_type: opts.userId ? "user" : "system",
    action: BRIEF_ACTION,
    entity_type: "content_item",
    entity_id: opts.contentId,
    details: { mode: opts.brief.mode, context: opts.brief.context },
  });
}

// The latest wish for a post; "decide for me" with no context when none was recorded.
export async function footageBrief(admin: SupabaseClient, contentId: string): Promise<FootageBrief> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", BRIEF_ACTION).eq("entity_id", contentId).order("id", { ascending: false }).limit(1);
  const details = (data?.[0] as { details?: { mode?: unknown; context?: unknown } } | undefined)?.details;
  return { mode: footageMode(details?.mode), context: cleanContext(details?.context) };
}
