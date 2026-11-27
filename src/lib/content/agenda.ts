import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { postStage, type Stage } from "./stage";
import { dayTimes, byTime, type JobTime, type PostTime } from "./post-time";
import { dateInZone } from "./posting-schedule";

// The posts of chosen days in the order they go out, each with its time and
// what each channel says (scheduled, published, failed): the "Today and
// tomorrow" panel on Posts and the Dashboard.

export type AgendaPost = { id: string; title: string; stage: Stage; time: PostTime; channels: { platform: string; status: string; at: string | null }[] };
export type AgendaDay = { date: string; label: string; posts: AgendaPost[] };

const addDay = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export async function readAgenda(db: SupabaseClient, brand: { id: string; timezone?: string | null }, days = 2): Promise<{ zone: string; days: AgendaDay[] }> {
  const { brandSchedule } = await import("@/lib/social/queue-publishing");
  const schedule = await brandSchedule(db, brand.id, brand.timezone);
  const zone = schedule.timezone;
  const today = dateInZone(new Date(), zone);
  const dates = Array.from({ length: days }, (_, i) => addDay(today, i));
  const { data } = await db
    .from("content_items")
    .select("id, title, status, format, proposed_date, created_at, video_asset_id, render_status, slide_asset_ids, slides_status")
    .eq("brand_id", brand.id)
    .in("proposed_date", dates)
    .neq("status", "rejected")
    .limit(200);
  type Row = { id: string; title: string; status: string; format: string | null; proposed_date: string; created_at: string; video_asset_id: string | null; render_status: string | null; slide_asset_ids: string[] | null; slides_status: string | null };
  const rows = (data ?? []) as Row[];
  const { data: jobRows } = rows.length ? await db.from("publish_jobs").select("content_id, platform, status, scheduled_at, published_at, updated_at").in("content_id", rows.map((r) => r.id)) : { data: [] };
  const jobsOf = new Map<string, (JobTime & { content_id: string })[]>();
  for (const j of (jobRows ?? []) as (JobTime & { content_id: string })[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  const label = (d: string, i: number) => `${i === 0 ? "Today" : i === 1 ? "Tomorrow" : ""} ${new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}`.trim();
  return {
    zone,
    days: dates.map((date, i) => {
      const onDay = rows.filter((r) => r.proposed_date === date);
      const times = dayTimes(date, onDay.map((r) => ({ id: r.id, createdAt: r.created_at })), jobsOf, schedule);
      return {
        date,
        label: label(date, i),
        posts: byTime(onDay, times).map((r) => {
          const jobs = jobsOf.get(r.id) ?? [];
          return {
            id: r.id,
            title: r.title,
            stage: postStage(r, r.status === "approved" || r.status === "published" ? jobs : undefined),
            time: times.get(r.id) ?? { at: null, kind: "none" as const },
            channels: jobs.map((j) => ({ platform: j.platform, status: j.status, at: j.status === "published" ? (j.published_at ?? j.updated_at ?? null) : (j.scheduled_at ?? null) })),
          };
        }),
      };
    }),
  };
}
