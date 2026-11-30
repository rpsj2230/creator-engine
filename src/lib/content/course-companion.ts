import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COMPANION_ACTION, COMPANION_FAILED_ACTION, companionKey, companionPrompt, parseCompanion, parseCompanionRecord, type Companion } from "./course-companion-core";
import { courseEpisodeOf, courseLinkLines, courseTrailerOf, episodeTitle, SERIES, seriesOf, seriesTitlePattern } from "./series";

// The build-along companion of each course episode (course-companion-core.ts):
// written by the writer's AI once the episode has a script, again whenever
// the script changes, and read by the post page, the video's visual plan,
// the public build-along page and the YouTube description.

// The latest companion of a post (whatever script it was written from).
export async function readCompanion(db: SupabaseClient, postId: string): Promise<Companion | null> {
  const { data } = await db.from("audit_logs").select("details").eq("action", COMPANION_ACTION).eq("entity_id", postId).order("id", { ascending: false }).limit(1);
  const row = (data ?? [])[0] as { details?: unknown } | undefined;
  return row ? parseCompanionRecord(row.details) : null;
}

// The companion of the previous episode, for the code to continue from.
async function previousCode(db: SupabaseClient, brandId: string, title: string): Promise<string | null> {
  const found = courseEpisodeOf(title);
  const n = seriesOf(title)?.episode ?? 0;
  if (!found || n <= 1) return null;
  for (let back = n - 1; back >= Math.max(1, n - 3); back--) {
    const { data } = await db.from("content_items").select("id, title").eq("brand_id", brandId).neq("status", "rejected").ilike("title", seriesTitlePattern(found.series, back)).order("created_at", { ascending: false }).limit(5);
    const id = ((data ?? []) as { id: string; title: string }[]).find((r) => seriesOf(r.title)?.episode === back)?.id;
    if (!id) continue;
    const companion = await readCompanion(db, id);
    if (companion?.code) return companion.code;
  }
  return null;
}

type Post = { id: string; brand_id: string; title: string | null; script: string | null };

// Writes the companion for a post whose script has none yet (or changed).
// Returns "written", "kept" (already current), "skipped" (not a course
// episode, or failed recently) or "failed". Never throws.
export async function ensureCompanion(admin: SupabaseClient, post: Post): Promise<"written" | "kept" | "skipped" | "failed"> {
  try {
    const found = courseEpisodeOf(post.title);
    const script = (post.script ?? "").trim();
    if (!found || script.length < 200) return "skipped";
    const key = companionKey(script);
    const current = await readCompanion(admin, post.id);
    if (current?.key === key) return "kept";
    // A failed attempt for this script waits two hours before the next.
    const since = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const { data: failed } = await admin.from("audit_logs").select("details").eq("action", COMPANION_FAILED_ACTION).eq("entity_id", post.id).gte("created_at", since).limit(5);
    if (((failed ?? []) as { details: { key?: string } | null }[]).some((f) => f.details?.key === key)) return "skipped";

    const { data: brand } = await admin.from("brands").select("created_by").eq("id", post.brand_id).maybeSingle();
    const ownerId = (brand as { created_by?: string } | null)?.created_by;
    if (!ownerId) return "skipped";
    const { series, lesson, index } = found;
    const lv = series.levels?.[lesson.level - 1];
    const build = lesson.practice.kind === "build";
    const { runAgent } = await import("@/lib/ai/gateway");
    const reply = await runAgent({
      brandId: post.brand_id,
      ownerId,
      agentKey: "scriptwriter",
      task: "course_companion",
      input: companionPrompt({
        series: series.fullName ?? series.name,
        episode: seriesOf(post.title)?.episode ?? index + 1,
        title: post.title ?? episodeTitle(series, index + 1, lesson.topic),
        lesson,
        level: lv ? { number: lesson.level, total: series.levels?.length ?? 0, name: lv.name } : null,
        stack: series.stack,
        project: series.project,
        script,
        previousCode: build ? await previousCode(admin, post.brand_id, post.title ?? "") : null,
      }),
      maxTokens: build ? 6000 : 2000,
      budgetMs: 120_000,
      effort: build ? "medium" : "low",
    }).catch(() => null);
    const companion = reply?.ok ? parseCompanion(reply.text, key, build) : null;
    if (!companion) {
      await admin.from("audit_logs").insert({ brand_id: post.brand_id, actor_type: "system", action: COMPANION_FAILED_ACTION, entity_type: "content_item", entity_id: post.id, details: { key, reason: reply?.ok ? "the answer could not be used" : (reply?.detail ?? "no model answered").slice(0, 300) } });
      return "failed";
    }
    await admin.from("audit_logs").insert({ brand_id: post.brand_id, actor_type: "agent", action: COMPANION_ACTION, entity_type: "content_item", entity_id: post.id, details: { ...companion, model: reply?.ok ? reply.model : null } });
    return "written";
  } catch (error) {
    console.error(`course companion for ${post.id}: ${error instanceof Error ? error.message : "failed"}`);
    return "failed";
  }
}

// Course episodes with a script and no current companion get one (a few per
// run, newest first). Called from the worker timer.
export async function keepCourseCompanions(admin: SupabaseClient, deadline: number, limit = 2): Promise<number> {
  let written = 0;
  for (const series of SERIES.filter((s) => s.course)) {
    if (Date.now() > deadline - 60_000 || written >= limit) break;
    const { data } = await admin
      .from("content_items")
      .select("id, brand_id, title, script")
      .ilike("title", seriesTitlePattern(series))
      .neq("status", "rejected")
      .not("script", "is", null)
      .order("created_at", { ascending: false })
      .limit(30);
    for (const post of (data ?? []) as Post[]) {
      if (Date.now() > deadline - 60_000 || written >= limit) break;
      if ((await ensureCompanion(admin, post)) === "written") written += 1;
    }
  }
  return written;
}

// The build-along lines for a course episode's YouTube description, once its
// companion is written ("" otherwise, or for any other post).
export async function courseDescriptionLines(db: SupabaseClient, post: { id: string; title: string | null }): Promise<string> {
  try {
    const { publicBaseUrl } = await import("@/lib/public-url");
    // The trailer links to the whole course and the glossary.
    if (courseTrailerOf(post.title)) return courseLinkLines(post.title, publicBaseUrl());
    if (!courseEpisodeOf(post.title)) return "";
    const companion = await readCompanion(db, post.id);
    if (!companion) return "";
    return courseLinkLines(post.title, publicBaseUrl());
  } catch {
    return "";
  }
}
