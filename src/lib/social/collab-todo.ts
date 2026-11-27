import type { SupabaseClient } from "@supabase/supabase-js";

// YouTube Collabs can only be added by hand in YouTube Studio, one video at
// a time. Each collaborator video published on YouTube leaves a to-do here,
// shown on Needs me with a link straight to that video in Studio, until the
// owner presses Done.

export const COLLAB_TODO_ACTION = "youtube.collab_todo";
export const COLLAB_DONE_ACTION = "youtube.collab_done";
// A video ticked off earlier, put back on the list (to send its invite link).
export const COLLAB_REOPEN_ACTION = "youtube.collab_reopen";
// The owner's choice to be reminded or not (latest wins). Off: YouTube gets
// only the collaborator's @handle in the description, and nothing waits here.
export const COLLAB_REMIND_ACTION = "youtube.collab_reminders";
export async function collabRemindersOn(db: SupabaseClient, brandId: string): Promise<boolean> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COLLAB_REMIND_ACTION).order("id", { ascending: false }).limit(1);
  return (data?.[0] as { details?: { on?: unknown } } | undefined)?.details?.on !== false;
}

// links: the invite links the owner pasted (sent to the collaborator by
// WhatsApp); hook: the post's opening line, for the message.
export type CollabTodo = { contentId: string; videoId: string; title: string; hook: string; who: string; at: string; studioUrl: string; links: string[] };

// Videos ticked off by "I've added them" (not sent by WhatsApp) in the last
// 30 days: they can be put back on the list to send their invite link.
export type CollabDone = { contentId: string; videoId: string; title: string; who: string; doneAt: string };

type TodoRow = { entity_id: string; details: { videoId?: string; title?: string; who?: string; at?: string } | null };
type DoneRow = { id: number; created_at: string; details: { videoId?: string; via?: string } | null };

async function collabState(db: SupabaseClient, brandId: string) {
  const [{ data: todos }, { data: done }, { data: reopened }] = await Promise.all([
    db.from("audit_logs").select("entity_id, details").eq("brand_id", brandId).eq("action", COLLAB_TODO_ACTION).order("id", { ascending: false }).limit(200),
    db.from("audit_logs").select("id, created_at, details").eq("brand_id", brandId).eq("action", COLLAB_DONE_ACTION).order("id", { ascending: false }).limit(1000),
    db.from("audit_logs").select("id, details").eq("brand_id", brandId).eq("action", COLLAB_REOPEN_ACTION).order("id", { ascending: false }).limit(500),
  ]);
  // Each video's latest tick-off, and its latest putting back: the later wins.
  const lastDone = new Map<string, DoneRow>();
  for (const d of (done ?? []) as DoneRow[]) if (d.details?.videoId && !lastDone.has(d.details.videoId)) lastDone.set(d.details.videoId, d);
  const lastReopen = new Map<string, number>();
  for (const r of (reopened ?? []) as { id: number; details: { videoId?: string } | null }[]) if (r.details?.videoId && !lastReopen.has(r.details.videoId)) lastReopen.set(r.details.videoId, r.id);
  const finished = (videoId: string) => {
    const d = lastDone.get(videoId);
    return Boolean(d && d.id > (lastReopen.get(videoId) ?? 0));
  };
  return { todos: (todos ?? []) as TodoRow[], lastDone, finished };
}

export async function openCollabTodos(db: SupabaseClient, brandId: string): Promise<CollabTodo[]> {
  if (!(await collabRemindersOn(db, brandId))) return [];
  const { todos, finished } = await collabState(db, brandId);
  const seen = new Set<string>();
  const out: CollabTodo[] = [];
  for (const row of todos) {
    const videoId = row.details?.videoId;
    if (!videoId || finished(videoId) || seen.has(videoId) || !/^[\w-]{6,20}$/.test(videoId)) continue;
    seen.add(videoId);
    out.push({ contentId: row.entity_id, videoId, title: row.details?.title ?? "", hook: "", who: row.details?.who ?? "", at: row.details?.at ?? "", studioUrl: `https://studio.youtube.com/video/${videoId}/edit`, links: [] });
  }
  if (out.length === 0) return out;
  // The invite links pasted so far (the latest for each video) and each post's hook.
  const { COLLAB_LINK_ACTION } = await import("./collab-invite-core");
  const [{ data: linkRows }, { data: posts }] = await Promise.all([
    db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COLLAB_LINK_ACTION).order("id", { ascending: false }).limit(1000),
    db.from("content_items").select("id, hook").in("id", [...new Set(out.map((t) => t.contentId))]),
  ]);
  const linksOf = new Map<string, string[]>();
  for (const r of (linkRows ?? []) as { details: { videoId?: string; links?: unknown } | null }[]) {
    const id = r.details?.videoId;
    if (id && !linksOf.has(id)) linksOf.set(id, Array.isArray(r.details?.links) ? (r.details!.links as unknown[]).filter((l): l is string => typeof l === "string") : []);
  }
  const hookOf = new Map(((posts ?? []) as { id: string; hook: string | null }[]).map((p) => [p.id, p.hook ?? ""]));
  return out.map((t) => ({ ...t, hook: hookOf.get(t.contentId) ?? "", links: linksOf.get(t.videoId) ?? [] }));
}

export async function recentlyDoneCollabs(db: SupabaseClient, brandId: string, days = 30): Promise<CollabDone[]> {
  const { todos, lastDone, finished } = await collabState(db, brandId);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const seen = new Set<string>();
  const out: CollabDone[] = [];
  for (const row of todos) {
    const videoId = row.details?.videoId;
    if (!videoId || seen.has(videoId) || !finished(videoId)) continue;
    seen.add(videoId);
    const d = lastDone.get(videoId)!;
    // Sent by WhatsApp already, or ticked off long ago: not offered again.
    if (d.details?.via === "whatsapp" || d.created_at < since) continue;
    out.push({ contentId: row.entity_id, videoId, title: row.details?.title ?? "", who: row.details?.who ?? "", doneAt: d.created_at });
  }
  return out;
}
