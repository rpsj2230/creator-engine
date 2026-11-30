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
    // A course series (series.ts) comes first: its next episode, in order,
    // until every episode is made; then deep dives on the best Shorts again.
    const course = await nextCourse(admin, brand.id);
    if (course) {
      const { data: created, error } = await admin
        .from("content_items")
        .insert({ brand_id: brand.id, title: course.title.slice(0, 200), language: "English", format: "long_video", pillar_id: course.pillarId, proposed_date: longVideoDate(now.toISOString().slice(0, 10)), created_by: brand.created_by, revision_note: course.note })
        .select("id")
        .single();
      if (!error && created) {
        await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: LONG_VIDEO_ACTION, entity_type: "content_item", entity_id: created.id, details: { series: course.series, title: course.title } });
        const { enqueue } = await import("./queue");
        await enqueue(admin, brand.id, [created.id as string]);
        made.push(course.title);
        continue;
      }
    }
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

// The next episode of a course series for a brand whose topics fit it.
async function nextCourse(admin: SupabaseClient, brandId: string): Promise<{ title: string; note: string; pillarId: string | null; series: string } | null> {
  const { SERIES, earlierTerms, episodeTitle, nextCourseEpisode, seriesTitlePattern } = await import("./series");
  const { courseEpisodeNote } = await import("./long-videos-core");
  const { data: pillars } = await admin.from("content_pillars").select("id, name").eq("brand_id", brandId).eq("status", "approved");
  const pillarList = (pillars ?? []) as { id: string; name: string }[];
  for (const series of SERIES.filter((s) => s.auto && s.format === "long_video")) {
    const pillar = pillarList.find((p) => series.pillars.test(p.name));
    if (!pillar) continue;
    const { data: rows } = await admin.from("content_items").select("title").eq("brand_id", brandId).neq("status", "rejected").ilike("title", seriesTitlePattern(series)).limit(200);
    const next = nextCourseEpisode(series, ((rows ?? []) as { title: string }[]).map((r) => r.title));
    if (!next) continue;
    return {
      title: episodeTitle(series, next.episode, next.topic),
      note: courseEpisodeNote({
        series: series.fullName ?? series.name,
        episode: next.episode,
        total: series.ideas.length,
        topic: next.topic,
        previous: next.previous,
        next: next.next,
        level: next.level,
        teach: next.lesson?.teach,
        agent: next.agent,
        cover: next.lesson?.cover,
        outcome: next.lesson?.outcome,
        practice: next.lesson?.practice,
        stack: series.stack,
        project: series.project,
        endsLevel: next.endsLevel,
        terms: next.lesson?.terms,
        earlier: earlierTerms(series, next.index),
      }),
      pillarId: pillar.id,
      series: series.key,
    };
  }
  return null;
}
