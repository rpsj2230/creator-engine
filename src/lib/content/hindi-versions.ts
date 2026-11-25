import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HINDI_SETTING_ACTION, HINDI_VERSION_ACTION, hindiDue, hindiNote, isHindiPost, parseHindiPerWeek } from "./hindi-versions-core";

// Makes the Hindi versions that are due, for every brand: the best approved
// (or published) English video of the last 60 days that has no Hindi version
// yet. The new post goes through the usual writing, reviews, voice and video,
// and waits for the owner's approval like any other.

type Source = { id: string; title: string; hook: string | null; script: string | null; caption: string | null; format: string; language: string | null; pillar_id: string | null; quality_score: number | null };

export async function keepHindiVersions(admin: SupabaseClient, now = new Date()): Promise<string[]> {
  const made: string[] = [];
  const { data: brands } = await admin.from("brands").select("id, created_by");
  for (const brand of (brands ?? []) as { id: string; created_by: string }[]) {
    const [{ data: setting }, { data: log }] = await Promise.all([
      admin.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", HINDI_SETTING_ACTION).order("id", { ascending: false }).limit(1),
      admin.from("audit_logs").select("details, created_at").eq("brand_id", brand.id).eq("action", HINDI_VERSION_ACTION).order("id", { ascending: false }).limit(500),
    ]);
    const perWeek = parseHindiPerWeek((setting?.[0] as { details?: unknown } | undefined)?.details ?? null);
    const rows = (log ?? []) as { details: { source?: string } | null; created_at: string }[];
    if (!hindiDue(perWeek, rows.map((r) => new Date(r.created_at)), now)) continue;
    const used = new Set(rows.map((r) => r.details?.source).filter(Boolean));
    const since = new Date(now.getTime() - 60 * 86_400_000).toISOString();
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
      .insert({ brand_id: brand.id, title: `Hindi version: ${source.title}`.slice(0, 200), language: "Hindi", format: source.format, pillar_id: source.pillar_id, created_by: brand.created_by, revision_note: hindiNote(source) })
      .select("id")
      .single();
    if (error || !created) continue;
    await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: HINDI_VERSION_ACTION, entity_type: "content_item", entity_id: created.id, details: { source: source.id, title: source.title } });
    const { enqueue } = await import("./queue");
    await enqueue(admin, brand.id, [created.id as string]);
    made.push(source.title);
  }
  return made;
}
