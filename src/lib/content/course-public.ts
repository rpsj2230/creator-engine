import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readCompanion } from "./course-companion";
import type { Companion } from "./course-companion-core";
import { courseEpisodeOf, seriesByKey, seriesOf, seriesTitlePattern, type CourseEpisode, type Series } from "./series";

// What the public build-along pages (/learn/<series>/<episode>) show. An
// episode's page opens only once its video is out on YouTube, so nothing is
// public before the owner approved and published it.

export type PublishedEpisode = { episode: number; postId: string; title: string; videoUrl: string | null };

export { learnPath } from "./series";

export function courseSeries(key: string): Series | null {
  const s = seriesByKey(key);
  return s?.course ? s : null;
}

// The episodes of a course already out on YouTube, by number (the latest
// post of each number when there are several).
export async function publishedEpisodes(db: SupabaseClient, series: Series): Promise<Map<number, PublishedEpisode>> {
  const { data: posts } = await db.from("content_items").select("id, title, created_at").ilike("title", seriesTitlePattern(series)).neq("status", "rejected").order("created_at", { ascending: true }).limit(400);
  const list = ((posts ?? []) as { id: string; title: string }[]).filter((p) => seriesOf(p.title)?.key === series.key);
  if (list.length === 0) return new Map();
  const { data: jobs } = await db.from("publish_jobs").select("content_id, post_url").eq("platform", "youtube").eq("status", "published").in("content_id", list.map((p) => p.id));
  const url = new Map(((jobs ?? []) as { content_id: string; post_url: string | null }[]).map((j) => [j.content_id, (j.post_url ?? "").split(/\s+/)[0] || null]));
  const out = new Map<number, PublishedEpisode>();
  for (const p of list) {
    if (!url.has(p.id)) continue;
    const n = seriesOf(p.title)?.episode ?? 0;
    // Episode 0 is the trailer: once it is out, the course page opens.
    if (n >= 0) out.set(n, { episode: n, postId: p.id, title: p.title, videoUrl: url.get(p.id) ?? null });
  }
  return out;
}

export type EpisodePage = { series: Series; episode: number; lesson: CourseEpisode | null; published: PublishedEpisode; companion: Companion | null };

export async function episodePage(db: SupabaseClient, seriesKey: string, episode: number): Promise<EpisodePage | null> {
  const series = courseSeries(seriesKey);
  if (!series || !Number.isInteger(episode) || episode < 1) return null;
  const published = (await publishedEpisodes(db, series)).get(episode);
  if (!published) return null;
  const companion = await readCompanion(db, published.postId);
  return { series, episode, lesson: courseEpisodeOf(published.title)?.lesson ?? series.course?.[episode - 1] ?? null, published, companion };
}
