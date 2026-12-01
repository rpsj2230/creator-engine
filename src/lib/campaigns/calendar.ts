import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brandSchedule } from "@/lib/social/queue-publishing";
import { dateInZone } from "@/lib/content/posting-schedule";
import { readKeeper } from "@/lib/content/keeper";
import { addDay, campaignFit, capacityFor, firstFreeDays, OWNER_DATE_ACTION, placeDates, rebalance, type CalendarPost, type Capacity, type DatePost, type Move } from "./calendar-core";
import { onReleaseCalendar as onCourseCalendar } from "@/lib/content/series";

// The shared calendar (calendar-core.ts) read from the database: how many
// posts each day can take, and how many it already has from every campaign.

type BrandRef = { id: string; timezone?: string | null };

async function zoneOf(db: SupabaseClient, brand: BrandRef): Promise<string | null> {
  if (brand.timezone !== undefined) return brand.timezone ?? null;
  const { data } = await db.from("brands").select("timezone").eq("id", brand.id).maybeSingle();
  return ((data as { timezone?: string | null } | null)?.timezone ?? null) as string | null;
}

export async function readCapacity(db: SupabaseClient, brand: BrandRef): Promise<{ capacity: Capacity; today: string }> {
  const [schedule, settings] = await Promise.all([brandSchedule(db, brand.id, await zoneOf(db, brand)), readKeeper(db, brand.id)]);
  return { capacity: capacityFor(schedule, settings.perDay), today: dateInZone(new Date(), schedule.timezone) };
}

// Posts already on each day from `from` on (any campaign), leaving out `except`.
async function takenFrom(db: SupabaseClient, brandId: string, from: string, except: string[] = []): Promise<Map<string, number>> {
  const { data } = await db.from("content_items").select("id, proposed_date").eq("brand_id", brandId).gte("proposed_date", from).neq("status", "rejected").limit(5000);
  const skip = new Set(except);
  const taken = new Map<string, number>();
  for (const row of (data ?? []) as { id: string; proposed_date: string }[]) if (!skip.has(row.id)) taken.set(row.proposed_date, (taken.get(row.proposed_date) ?? 0) + 1);
  return taken;
}

// Dates for new posts of one campaign, around everything already planned,
// always inside the campaign's dates: when they are full, the extra posts go
// on the least crowded days and the owner chooses on the campaign's page
// (keep them there, or move them after the campaign).
export async function datesForPosts(db: SupabaseClient, brand: BrandRef, start: string, end: string, count: number, except: string[] = []): Promise<string[]> {
  const { capacity, today } = await readCapacity(db, brand);
  const notBefore = addDay(today, 1);
  const taken = await takenFrom(db, brand.id, start < notBefore ? start : notBefore, except);
  return placeDates(start, end, count, capacity, taken, notBefore, { inside: true });
}

// The owner chose to keep these posts on their days although the days are
// over their posting times (they go out at extra times those days).
export const CAMPAIGN_KEEP_ACTION = "campaign.keep_extra_posts";

type CampaignRow = { id: string; name: string; starts_on: string | null; ends_on: string | null };
export type CampaignDates = { campaign: CampaignRow; outside: DatePost[]; extra: DatePost[]; after: string[] };

// Whether a campaign's posts fit its dates (see campaignFit), with the dates
// its extra posts would get after the campaign if the owner moves them.
export async function campaignDates(db: SupabaseClient, brand: BrandRef, campaign: CampaignRow): Promise<CampaignDates> {
  const empty = { campaign, outside: [], extra: [], after: [] };
  if (!campaign.starts_on && !campaign.ends_on) return empty;
  const { capacity, today } = await readCapacity(db, brand);
  const { data } = await db.from("content_items").select("id, title, status, proposed_date, created_at").eq("campaign_id", campaign.id).gte("proposed_date", today).neq("status", "rejected").limit(1000);
  const rows = (data ?? []) as { id: string; title: string; status: string; proposed_date: string; created_at: string }[];
  if (rows.length === 0) return empty;
  const ids = rows.map((r) => r.id);
  const [jobsR, keptR, taken] = await Promise.all([
    db.from("publish_jobs").select("content_id").in("content_id", ids).in("status", ["queued", "publishing"]),
    db.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", CAMPAIGN_KEEP_ACTION).eq("entity_id", campaign.id).limit(50),
    takenFrom(db, brand.id, today),
  ]);
  const scheduled = new Set(((jobsR.data ?? []) as { content_id: string }[]).map((j) => j.content_id));
  const kept = new Set(((keptR.data ?? []) as { details: { ids?: unknown } | null }[]).flatMap((r) => (Array.isArray(r.details?.ids) ? (r.details!.ids as string[]) : [])));
  // A course episode keeps its day (the course runs on a fixed rhythm).
  const posts: DatePost[] = rows.map((r) => ({ id: r.id, date: r.proposed_date, fixed: r.status === "published" || onCourseCalendar(r.title), scheduled: scheduled.has(r.id), createdAt: r.created_at }));
  const fit = campaignFit(posts, { start: campaign.starts_on, end: campaign.ends_on }, taken, capacity, today, kept);
  // Where the extra posts would go after the campaign (their own places freed).
  const freed = new Map(taken);
  for (const p of fit.extra) freed.set(p.date, (freed.get(p.date) ?? 1) - 1);
  const after = fit.extra.length && campaign.ends_on ? firstFreeDays(campaign.ends_on, fit.extra.length, capacity, freed) : [];
  return { campaign, ...fit, after };
}

// The campaigns whose posts do not fit their dates, for Needs me.
export async function campaignsOffDates(db: SupabaseClient, brand: BrandRef): Promise<CampaignDates[]> {
  const { today } = await readCapacity(db, brand);
  const { data } = await db.from("campaigns").select("id, name, starts_on, ends_on").eq("brand_id", brand.id).or(`ends_on.gte.${today},ends_on.is.null`).limit(100);
  // Each running campaign is looked at side by side (in turn, they added up).
  const fits = await Promise.all(((data ?? []) as CampaignRow[]).map((c) => campaignDates(db, brand, c)));
  return fits.filter((fit) => fit.outside.length > 0 || fit.extra.length > 0);
}

// The owner's four choices on the campaign's page.
export async function keepExtraPosts(db: SupabaseClient, brand: BrandRef, fit: CampaignDates, userId: string): Promise<string> {
  const ids = fit.extra.map((p) => p.id);
  if (ids.length === 0) return "Nothing to keep: every post has a posting time.";
  await db.from("audit_logs").insert({ brand_id: brand.id, actor_id: userId, action: CAMPAIGN_KEEP_ACTION, entity_type: "campaign", entity_id: fit.campaign.id, details: { ids } });
  return `Kept ${ids.length} post${ids.length === 1 ? "" : "s"} inside the campaign's dates: on those days they go out at extra times, after the usual posting times.`;
}

export async function moveExtraAfter(db: SupabaseClient, brand: BrandRef, fit: CampaignDates): Promise<string> {
  if (fit.extra.length === 0 || fit.after.length < fit.extra.length) return "There are no free posting times after the campaign to move them to.";
  for (let i = 0; i < fit.extra.length; i += 1) await db.from("content_items").update({ proposed_date: fit.after[i] }).eq("id", fit.extra[i].id).eq("brand_id", brand.id);
  const end = fit.after[fit.after.length - 1];
  if (!fit.campaign.ends_on || end > fit.campaign.ends_on) await db.from("campaigns").update({ ends_on: end }).eq("id", fit.campaign.id).eq("brand_id", brand.id);
  return `Moved ${fit.extra.length} post${fit.extra.length === 1 ? "" : "s"} after the campaign, to free posting times; the campaign now ends on ${end}.`;
}

// Returns the message and the scheduled posts that moved: the caller
// schedules those again for their new day.
export async function bringInside(db: SupabaseClient, brand: BrandRef, fit: CampaignDates, userId: string): Promise<{ message: string; rescheduled: string[] }> {
  const posts = fit.outside;
  if (posts.length === 0 || !fit.campaign.ends_on) return { message: "Every post is already inside the campaign's dates.", rescheduled: [] };
  const { capacity, today } = await readCapacity(db, brand);
  const notBefore = addDay(today, 1);
  const start = fit.campaign.starts_on && fit.campaign.starts_on > notBefore ? fit.campaign.starts_on : notBefore;
  if (start > fit.campaign.ends_on) return { message: "The campaign's dates have passed: extend the campaign instead.", rescheduled: [] };
  const taken = await takenFrom(db, brand.id, start, posts.map((p) => p.id));
  const dates = placeDates(start, fit.campaign.ends_on, posts.length, capacity, taken, notBefore, { inside: true });
  const moved: DatePost[] = [];
  for (let i = 0; i < posts.length; i += 1) {
    const { error } = await db.from("content_items").update({ proposed_date: dates[i] }).eq("id", posts[i].id).eq("brand_id", brand.id);
    if (!error) moved.push(posts[i]);
  }
  // Bringing them in means accepting extra posting times on full days.
  await db.from("audit_logs").insert({ brand_id: brand.id, actor_id: userId, action: CAMPAIGN_KEEP_ACTION, entity_type: "campaign", entity_id: fit.campaign.id, details: { ids: moved.map((p) => p.id) } });
  const rescheduled = moved.filter((p) => p.scheduled).map((p) => p.id);
  return {
    message: `Brought ${moved.length} post${moved.length === 1 ? "" : "s"} back inside the campaign's dates${rescheduled.length ? `; ${rescheduled.length} already scheduled ${rescheduled.length === 1 ? "is" : "are"} scheduled again for ${rescheduled.length === 1 ? "its" : "their"} new day` : ""}. On days already full they go out at extra times.${moved.length < posts.length ? ` ${posts.length - moved.length} could not be moved.` : ""}`,
    rescheduled,
  };
}

export async function extendToFit(db: SupabaseClient, brand: BrandRef, fit: CampaignDates): Promise<string> {
  if (fit.outside.length === 0) return "Every post is already inside the campaign's dates.";
  const first = fit.outside[0].date;
  const last = fit.outside[fit.outside.length - 1].date;
  const starts = fit.campaign.starts_on && first < fit.campaign.starts_on ? first : fit.campaign.starts_on;
  const ends = fit.campaign.ends_on && last > fit.campaign.ends_on ? last : fit.campaign.ends_on;
  await db.from("campaigns").update({ starts_on: starts, ends_on: ends }).eq("id", fit.campaign.id).eq("brand_id", brand.id);
  return `The campaign now runs ${starts ?? "from now"} to ${ends ?? "no end"}, so all its posts are inside its dates.`;
}

const FIXED_JOBS = ["queued", "publishing", "published"];

// Evens out the crowded days from today on (see rebalance) and saves the
// moves. Returns what moved, for the owner's notification.
export async function rebalanceCalendar(db: SupabaseClient, brand: BrandRef, limit = 40, dry = false): Promise<Move[]> {
  const { capacity, today } = await readCapacity(db, brand);
  const { data } = await db.from("content_items").select("id, title, status, proposed_date, campaign_id, created_at").eq("brand_id", brand.id).gte("proposed_date", today).neq("status", "rejected").limit(5000);
  type Row = { id: string; title: string; status: string; proposed_date: string; campaign_id: string | null; created_at: string };
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return [];
  // Only worth the reads when some day is over its posting times.
  const perDay = new Map<string, number>();
  for (const r of rows) perDay.set(r.proposed_date, (perDay.get(r.proposed_date) ?? 0) + 1);
  if (![...perDay].some(([date, n]) => n > capacity(date))) return [];

  const ids = rows.map((r) => r.id);
  const [jobsR, ownerR, campaignsR] = await Promise.all([
    db.from("publish_jobs").select("content_id").in("content_id", ids).in("status", FIXED_JOBS),
    db.from("audit_logs").select("entity_id, details").eq("brand_id", brand.id).eq("action", OWNER_DATE_ACTION).in("entity_id", ids),
    db.from("campaigns").select("id, starts_on, ends_on").eq("brand_id", brand.id),
  ]);
  const scheduled = new Set(((jobsR.data ?? []) as { content_id: string }[]).map((j) => j.content_id));
  // A date the owner set stays, for as long as the post is still on it.
  const ownerDate = new Map<string, string>();
  for (const r of (ownerR.data ?? []) as { entity_id: string; details: { date?: string } | null }[]) if (r.details?.date) ownerDate.set(r.entity_id, r.details.date);
  const windows = new Map(((campaignsR.data ?? []) as { id: string; starts_on: string | null; ends_on: string | null }[]).map((c) => [c.id, { start: c.starts_on, end: c.ends_on }]));
  const posts: CalendarPost[] = rows.map((r) => ({
    id: r.id,
    title: r.title,
    date: r.proposed_date,
    // A course episode keeps its day: the course runs on a fixed rhythm.
    fixed: r.status === "published" || scheduled.has(r.id) || ownerDate.get(r.id) === r.proposed_date || onCourseCalendar(r.title),
    approved: r.status === "approved",
    createdAt: r.created_at,
    window: r.campaign_id ? windows.get(r.campaign_id) : undefined,
  }));
  const moves = rebalance(posts, capacity, today).slice(0, limit);
  if (!dry) for (const m of moves) await db.from("content_items").update({ proposed_date: m.to }).eq("id", m.id).eq("brand_id", brand.id).eq("proposed_date", m.from);
  return moves;
}
