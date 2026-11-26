import type { SupabaseClient } from "@supabase/supabase-js";

// YouTube Collabs can only be added by hand in YouTube Studio, one video at
// a time. Each collaborator video published on YouTube leaves a to-do here,
// shown on Needs me with a link straight to that video in Studio, until the
// owner presses Done.

export const COLLAB_TODO_ACTION = "youtube.collab_todo";
export const COLLAB_DONE_ACTION = "youtube.collab_done";
// The owner's choice to be reminded or not (latest wins). Off: YouTube gets
// only the collaborator's @handle in the description, and nothing waits here.
export const COLLAB_REMIND_ACTION = "youtube.collab_reminders";
export async function collabRemindersOn(db: SupabaseClient, brandId: string): Promise<boolean> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COLLAB_REMIND_ACTION).order("id", { ascending: false }).limit(1);
  return (data?.[0] as { details?: { on?: unknown } } | undefined)?.details?.on !== false;
}

export type CollabTodo = { contentId: string; videoId: string; title: string; who: string; at: string; studioUrl: string };

export async function openCollabTodos(db: SupabaseClient, brandId: string): Promise<CollabTodo[]> {
  if (!(await collabRemindersOn(db, brandId))) return [];
  const [{ data: todos }, { data: done }] = await Promise.all([
    db.from("audit_logs").select("entity_id, details").eq("brand_id", brandId).eq("action", COLLAB_TODO_ACTION).order("id", { ascending: false }).limit(200),
    db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COLLAB_DONE_ACTION).order("id", { ascending: false }).limit(1000),
  ]);
  const finished = new Set(((done ?? []) as { details: { videoId?: string } | null }[]).map((d) => d.details?.videoId).filter(Boolean));
  const seen = new Set<string>();
  const out: CollabTodo[] = [];
  for (const row of (todos ?? []) as { entity_id: string; details: { videoId?: string; title?: string; who?: string; at?: string } | null }[]) {
    const videoId = row.details?.videoId;
    if (!videoId || finished.has(videoId) || seen.has(videoId) || !/^[\w-]{6,20}$/.test(videoId)) continue;
    seen.add(videoId);
    out.push({ contentId: row.entity_id, videoId, title: row.details?.title ?? "", who: row.details?.who ?? "", at: row.details?.at ?? "", studioUrl: `https://studio.youtube.com/video/${videoId}/edit` });
  }
  return out;
}
