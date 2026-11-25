import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brandSchedule } from "@/lib/social/queue-publishing";
import { dateInZone } from "@/lib/content/posting-schedule";
import { readKeeper } from "@/lib/content/keeper";
import { addDay, capacityFor, OWNER_DATE_ACTION, placeDates, rebalance, type CalendarPost, type Capacity, type Move } from "./calendar-core";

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

// Dates for new posts of one campaign, around everything already planned.
export async function datesForPosts(db: SupabaseClient, brand: BrandRef, start: string, end: string, count: number, except: string[] = []): Promise<string[]> {
  const { capacity, today } = await readCapacity(db, brand);
  const notBefore = addDay(today, 1);
  const taken = await takenFrom(db, brand.id, start < notBefore ? start : notBefore, except);
  return placeDates(start, end, count, capacity, taken, notBefore);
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
    fixed: r.status === "published" || scheduled.has(r.id) || ownerDate.get(r.id) === r.proposed_date,
    approved: r.status === "approved",
    createdAt: r.created_at,
    window: r.campaign_id ? windows.get(r.campaign_id) : undefined,
  }));
  const moves = rebalance(posts, capacity, today).slice(0, limit);
  if (!dry) for (const m of moves) await db.from("content_items").update({ proposed_date: m.to }).eq("id", m.id).eq("brand_id", brand.id).eq("proposed_date", m.from);
  return moves;
}
