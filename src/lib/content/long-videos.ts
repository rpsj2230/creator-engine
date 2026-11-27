import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hindiDue, isHindiPost } from "./hindi-versions-core";
import { LONG_SETTING_ACTION, LONG_VIDEO_ACTION, longVideoDate, longVideoNote, parseLongPerWeek } from "./long-videos-core";

// Whether the database accepts long videos yet (migration 0033). Checked by
// saving and removing a draft; remembered for half an hour.
let readyMemo: { at: number; ok: boolean } | null = null;
export async function longVideosReady(admin: SupabaseClient, brand: { id: string; created_by: string }): Promise<boolean> {
  if (readyMemo && Date.now() - readyMemo.at < 30 * 60_000) return readyMemo.ok;
  const { data, error } = await admin.from("content_items").insert({ brand_id: brand.id, title: "(checking long videos)", format: "long_video", status: "draft", created_by: brand.created_by }).select("id").maybeSingle();
  if (data?.id) await admin.from("content_items").delete().eq("id", data.id);
  const ok = !error;
  readyMemo = { at: Date.now(), ok };
  return ok;
}

type Source = { id: string; title: string; hook: string | null; script: string | null; caption: string | null; format: string; language: string | null; pillar_id: string | null; quality_score: number | null };

// Plans this week's long video for each brand that wants one: the deep dive
// on its best recent Short not yet used for one. Written now, approved by
// the owner, dated on a Saturday.
export async function keepLongVideos(admin: SupabaseClient, now = new Date()): Promise<string[]> {
  const made: string[] = [];
  const { data: brands } = await admin.from("brands").select("id, created_by");
  for (const brand of (brands ?? []) as { id: string; created_by: string }[]) {
    const [{ data: setting }, { data: log }] = await Promise.all([
      admin.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", LONG_SETTING_ACTION).order("id", { ascending: false }).limit(1),
      admin.from("audit_logs").select("details, created_at").eq("brand_id", brand.id).eq("action", LONG_VIDEO_ACTION).order("id", { ascending: false }).limit(300),
    ]);
    const perWeek = parseLongPerWeek((setting?.[0] as { details?: unknown } | undefined)?.details ?? null);
    const rows = (log ?? []) as { details: { source?: string } | null; created_at: string }[];
    if (!hindiDue(perWeek, rows.map((r) => new Date(r.created_at)), now)) continue;
    if (!(await longVideosReady(admin, brand))) continue;
    const used = new Set(rows.map((r) => r.details?.source).filter(Boolean));
    const since = new Date(now.getTime() - 45 * 86_400_000).toISOString();
    const { data: candidates } = await admin
      .from("content_items")
      .select("id, title, hook, script, caption, format, language, pillar_id, quality_score")
      .eq("brand_id", brand.id)
      .in("status", ["approved", "published"])
      .eq("format", "short_video")
      .gte("created_at", since)
      .order("quality_score", { ascending: false, nullsFirst: false })
      .limit(60);
    const source = ((candidates ?? []) as Source[]).find((c) => !used.has(c.id) && !isHindiPost(c) && (c.script ?? "").trim().length > 40);
    if (!source) continue;
    const { data: created, error } = await admin
      .from("content_items")
      .insert({ brand_id: brand.id, title: `Deep dive: ${source.title}`.slice(0, 200), language: source.language ?? "English", format: "long_video", pillar_id: source.pillar_id, proposed_date: longVideoDate(now.toISOString().slice(0, 10)), created_by: brand.created_by, revision_note: longVideoNote(source) })
      .select("id")
      .single();
    if (error || !created) continue;
    await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: LONG_VIDEO_ACTION, entity_type: "content_item", entity_id: created.id, details: { source: source.id, title: source.title } });
    const { enqueue } = await import("./queue");
    await enqueue(admin, brand.id, [created.id as string]);
    made.push(source.title);
  }
  return made;
}
