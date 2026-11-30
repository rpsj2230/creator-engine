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
    // While a launched course is running (keepCourses), its episodes are the
    // long videos; deep dives on the best Shorts come back once it is done.
    if (await courseRunning(admin, brand.id)) continue;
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

// The launch of each course for a brand (set once by the owner), latest first.
async function launchesFor(admin: SupabaseClient, brandId: string) {
  const { COURSE_LAUNCH_ACTION, parseLaunch } = await import("./course-launch-core");
  const { data } = await admin.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COURSE_LAUNCH_ACTION).order("id", { ascending: false }).limit(20);
  const seen = new Set<string>();
  const out = [];
  for (const row of (data ?? []) as { details: unknown }[]) {
    const launch = parseLaunch(row.details);
    if (launch && !seen.has(launch.series)) {
      seen.add(launch.series);
      out.push(launch);
    }
  }
  return out;
}

async function coursePosts(admin: SupabaseClient, brandId: string, series: import("./series").Series) {
  const { seriesTitlePattern, seriesOf } = await import("./series");
  const { data } = await admin.from("content_items").select("title, status, proposed_date").eq("brand_id", brandId).neq("status", "rejected").ilike("title", seriesTitlePattern(series)).limit(300);
  return ((data ?? []) as { title: string; status: string; proposed_date: string | null }[]).filter((p) => seriesOf(p.title)?.key === series.key).map((p) => ({ title: p.title, status: p.status, date: p.proposed_date }));
}

// The campaign a course's posts belong to (one per course and brand): made
// once, remembered by its id (renaming it in the app keeps it), its end
// date widened when episodes move later. Its posts keep their own dates:
// the campaign's date tools leave course episodes alone.
const COURSE_CAMPAIGN_ACTION = "course.campaign";
async function courseCampaign(admin: SupabaseClient, brand: { id: string; created_by: string }, series: import("./series").Series, start: string, pillarId: string | null): Promise<string | null> {
  const { data: records } = await admin.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", COURSE_CAMPAIGN_ACTION).order("id", { ascending: false }).limit(20);
  let id = ((records ?? []) as { details: { series?: string; campaignId?: string } | null }[]).find((r) => r.details?.series === series.key)?.details?.campaignId ?? null;
  if (id) {
    const { data: found } = await admin.from("campaigns").select("id").eq("id", id).maybeSingle();
    if (!found) id = null;
  }
  if (id) return id;
  const { courseCalendar } = await import("./course-launch-core");
  const calendar = courseCalendar(series, start);
  const { data: created, error } = await admin
    .from("campaigns")
    .insert({
      brand_id: brand.id,
      name: series.fullName ?? series.name,
      brief: series.promise,
      objective: "Take viewers from zero to building their own AI agent, one episode every other day, each with a hands-on step and a build-along page.",
      status: "active",
      pillar_id: pillarId,
      starts_on: start,
      ends_on: calendar[calendar.length - 1]?.date ?? start,
      target_count: calendar.length,
      color: "#7C3AED",
      created_by: brand.created_by,
    })
    .select("id")
    .single();
  if (error || !created) return null;
  await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: COURSE_CAMPAIGN_ACTION, entity_type: "campaign", entity_id: created.id, details: { series: series.key, campaignId: created.id } });
  return created.id as string;
}

// Every post of the course in its campaign, and the campaign's dates wide
// enough to hold all of them.
async function placeInCampaign(admin: SupabaseClient, brandId: string, series: import("./series").Series, campaignId: string): Promise<void> {
  const { seriesTitlePattern, seriesOf } = await import("./series");
  const { data } = await admin.from("content_items").select("id, title, proposed_date, campaign_id").eq("brand_id", brandId).neq("status", "rejected").ilike("title", seriesTitlePattern(series)).limit(300);
  const rows = ((data ?? []) as { id: string; title: string; proposed_date: string | null; campaign_id: string | null }[]).filter((r) => seriesOf(r.title)?.key === series.key);
  const loose = rows.filter((r) => r.campaign_id !== campaignId).map((r) => r.id);
  if (loose.length) await admin.from("content_items").update({ campaign_id: campaignId }).in("id", loose).eq("brand_id", brandId);
  const dates = rows.map((r) => r.proposed_date).filter((d): d is string => Boolean(d)).sort();
  if (dates.length) {
    await admin.from("campaigns").update({ ends_on: dates[dates.length - 1] }).eq("id", campaignId).lt("ends_on", dates[dates.length - 1]);
    await admin.from("campaigns").update({ starts_on: dates[0] }).eq("id", campaignId).gt("starts_on", dates[0]);
  }
}

// Whether a brand has a launched course with episodes still to make.
async function courseRunning(admin: SupabaseClient, brandId: string): Promise<boolean> {
  const { seriesByKey, nextCourseEpisode } = await import("./series");
  for (const launch of await launchesFor(admin, brandId)) {
    const series = seriesByKey(launch.series);
    if (series?.course && nextCourseEpisode(series, (await coursePosts(admin, brandId, series)).map((p) => p.title))) return true;
  }
  return false;
}

// Launched courses (course-launch-core.ts): their trailer, then each episode
// in order on its date, written ahead of time for the owner to approve. One
// new post per course per run (the worker runs every few minutes).
// With `prepare` (the owner asked for the whole course at once), every
// remaining episode of one course is created in this run, dated in turn,
// and left for a build session to write (not queued for the app's writer).
export async function keepCourses(admin: SupabaseClient, now = new Date(), prepare?: { brandId: string; series: string }): Promise<string[]> {
  const made: string[] = [];
  const { seriesByKey, earlierTerms, nextCourseEpisode } = await import("./series");
  const { nextCourseStep, courseTrailerNote } = await import("./course-launch-core");
  const { courseEpisodeNote } = await import("./long-videos-core");
  const today = now.toISOString().slice(0, 10);
  const { data: brands } = await admin.from("brands").select("id, created_by");
  for (const brand of (brands ?? []) as { id: string; created_by: string }[]) {
    if (prepare && brand.id !== prepare.brandId) continue;
    const launches = (await launchesFor(admin, brand.id)).filter((l) => !prepare || l.series === prepare.series);
    if (launches.length === 0) continue;
    if (!(await longVideosReady(admin, brand))) continue;
    const { data: pillars } = await admin.from("content_pillars").select("id, name").eq("brand_id", brand.id).eq("status", "approved");
    for (const launch of launches) {
      const series = seriesByKey(launch.series);
      if (!series?.course) continue;
      const coursePillar = ((pillars ?? []) as { id: string; name: string }[]).find((p) => series.pillars.test(p.name));
      const campaignId = await courseCampaign(admin, brand, series, launch.start, coursePillar?.id ?? null).catch(() => null);
      if (campaignId) await placeInCampaign(admin, brand.id, series, campaignId).catch(() => undefined);
      for (let round = 0; round < (prepare ? 40 : 1); round++) {
        const posts = await coursePosts(admin, brand.id, series);
        const step = nextCourseStep(series, launch, posts, today, { all: Boolean(prepare) });
        if (!step) break;
        let note: string;
        if (step.kind === "trailer") {
          note = courseTrailerNote(series);
        } else {
          const next = nextCourseEpisode(series, posts.map((p) => p.title));
          if (!next) continue;
          note = courseEpisodeNote({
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
          });
        }
        const pillar = ((pillars ?? []) as { id: string; name: string }[]).find((p) => series.pillars.test(p.name));
        const { data: created, error } = await admin
          .from("content_items")
          .insert({ brand_id: brand.id, title: step.title.slice(0, 200), language: "English", format: "long_video", pillar_id: pillar?.id ?? null, campaign_id: campaignId, proposed_date: step.date, created_by: brand.created_by, revision_note: note })
          .select("id")
          .single();
        if (error || !created) break;
        await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: LONG_VIDEO_ACTION, entity_type: "content_item", entity_id: created.id, details: { series: series.key, title: step.title, date: step.date, ...(prepare ? { prepared: true } : {}) } });
        if (!prepare) {
          const { enqueue } = await import("./queue");
          await enqueue(admin, brand.id, [created.id as string]);
        }
        made.push(step.title);
      }
    }
  }
  return made;
}
