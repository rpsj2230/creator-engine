import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brandSchedule, queuePublishing } from "@/lib/social/queue-publishing";
import { outputState } from "@/lib/media/build-missing-core";
import { dateInZone } from "./posting-schedule";
import { addDays, dayNeeds, gapsToFill, KEEPER_ACTION, KEEPER_REPORT_ACTION, parseKeeper, slotsOn, type DayState, type KeeperSettings } from "./keeper-core";

type Brand = { id: string; created_by: string; timezone: string | null; primary_language: string | null };

export async function readKeeper(db: SupabaseClient, brandId: string): Promise<KeeperSettings> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", KEEPER_ACTION).order("id", { ascending: false }).limit(1);
  return parseKeeper((data?.[0] as { details?: unknown } | undefined)?.details ?? null);
}

export type KeeperReport = {
  at: string;
  days: (DayState & { toPlan: number; notScheduled: number })[];
  planned: string[];
  shelf: { approved: number; waiting: number; added: string[] };
  filled: string[];
  problems: string[];
};

const SCHEDULED = ["queued", "running", "published"];

// The coming days as they stand: posting times, posts planned, approved and scheduled.
export async function comingDays(db: SupabaseClient, brand: Pick<Brand, "id" | "timezone">, settings: KeeperSettings, days: number, now = new Date()) {
  const schedule = await brandSchedule(db, brand.id, brand.timezone);
  const today = dateInZone(now, schedule.timezone);
  const dates = Array.from({ length: days }, (_, i) => addDays(today, i));
  const { data: rows } = await db.from("content_items").select("id, proposed_date, status").eq("brand_id", brand.id).gte("proposed_date", today).lte("proposed_date", dates[dates.length - 1]).neq("status", "rejected").limit(1000);
  const posts = (rows ?? []) as { id: string; proposed_date: string; status: string }[];
  const { data: jobs } = posts.length ? await db.from("publish_jobs").select("content_id, status").in("content_id", posts.map((p) => p.id)).in("status", SCHEDULED) : { data: [] };
  const scheduled = new Set(((jobs ?? []) as { content_id: string }[]).map((j) => j.content_id));
  const state = dates.map((date) => {
    const times = slotsOn(schedule, date, settings.perDay, date === today ? now : undefined);
    const mine = posts.filter((p) => p.proposed_date === date);
    const sched = mine.filter((p) => scheduled.has(p.id) || p.status === "published").length;
    const approved = mine.filter((p) => p.status === "approved" && !scheduled.has(p.id)).length;
    return { date, times, slots: times.length, planned: mine.length, approved, scheduled: sched };
  });
  return { schedule, today, state };
}

// One pass of the keeper for one brand: plan the coming days, keep the
// shelf stocked, fill the gaps that are close. Each step is limited per run
// so a pass stays short; the next pass carries on.
export async function keepSlots(admin: SupabaseClient, brand: Brand, deadline: number, now = new Date()): Promise<KeeperReport | null> {
  const settings = await readKeeper(admin, brand.id);
  if (!settings.enabled) return null;
  const report: KeeperReport = { at: now.toISOString(), days: [], planned: [], shelf: { approved: 0, waiting: 0, added: [] }, filled: [], problems: [] };
  // 0. One calendar for every campaign: a crowded day's posts that are not
  // scheduled yet move to the nearest day with room.
  const { rebalanceCalendar } = await import("@/lib/campaigns/calendar");
  const moved = await rebalanceCalendar(admin, brand).catch(() => []);
  if (moved.length > 0) {
    const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    await admin.from("notifications").insert({
      brand_id: brand.id,
      type: "approval",
      title: `Moved ${moved.length} post${moved.length === 1 ? "" : "s"} off crowded days`,
      body: moved.map((m) => `“${String(m.title ?? "").slice(0, 60)}” ${day(m.from)} → ${day(m.to)}`).join("; ").slice(0, 900),
      link: "/content",
    });
  }
  const { state } = await comingDays(admin, brand, settings, settings.planDays, now);
  const { tryStandIn } = await import("./standin");
  const { enqueue } = await import("./queue");

  // 1. Plan: every posting time in the coming days gets a post, written early.
  // Ideas are read (and checked for repeats) only when a posting time needs a post.
  const toPlan = Math.min(12, state.reduce((n, day) => n + dayNeeds(day).toPlan, 0));
  const { data: ideaRows } = toPlan > 0 ? await admin.from("ideas").select("id, title, pillar_id, campaign_id, status").eq("brand_id", brand.id).in("status", ["shortlisted", "new"]).order("status", { ascending: false }).order("created_at", { ascending: true }).limit(Math.min(100, toPlan * 3)) : { data: [] };
  // Never a post that repeats one already made or planned (in any campaign).
  const { dropRepeatIdeas } = await import("./repeats-server");
  const ideas = (await dropRepeatIdeas(admin, brand.id, (ideaRows ?? []) as { id: string; title: string; pillar_id: string | null; campaign_id: string | null }[])).keep;
  let made = 0;
  const toWrite: string[] = [];
  for (const day of state) {
    for (let n = dayNeeds(day).toPlan; n > 0 && made < 12 && Date.now() + 30_000 < deadline; n -= 1) {
      const idea = ideas.shift();
      if (idea) {
        const { withPillar } = await import("./pillar-fill");
        const { data: item, error } = await admin.from("content_items").insert(await withPillar(admin, { brand_id: brand.id, idea_id: idea.id, pillar_id: idea.pillar_id, campaign_id: idea.campaign_id, title: idea.title, language: brand.primary_language ?? "English", format: "short_video", proposed_date: day.date, created_by: brand.created_by })).select("id").single();
        if (error || !item) {
          report.problems.push(error?.message ?? "A post could not be planned.");
          break;
        }
        await admin.from("ideas").update({ status: "used" }).eq("id", idea.id);
        toWrite.push(item.id as string);
        report.planned.push(`${day.date}: ${idea.title}`);
      } else {
        // No ideas left: an evergreen bank post takes the date (written and reviewed already).
        const { data: item } = await admin.from("content_items").insert({ brand_id: brand.id, title: "Evergreen post", language: brand.primary_language ?? "English", format: "short_video", proposed_date: day.date, created_by: brand.created_by }).select("id").single();
        if (!item) break;
        const used = await tryStandIn(item.id as string, brand.created_by, { force: true });
        if (!used.used) {
          await admin.from("content_items").delete().eq("id", item.id);
          report.problems.push(`No ideas or evergreen posts left to plan ${day.date}. Add ideas, or let the evergreen bank top up.`);
          break;
        }
        report.planned.push(`${day.date}: ${used.title} (evergreen)`);
      }
      made += 1;
    }
  }
  if (toWrite.length > 0) await enqueue(admin, brand.id, toWrite);

  // 2. The reserve shelf: approved posts with no date, written and built.
  const { data: undated } = await admin.from("content_items").select("id, title, status, format, video_asset_id, render_status, slide_asset_ids, slides_status").eq("brand_id", brand.id).is("proposed_date", null).in("status", ["approved", "ready_for_approval", "in_review", "draft", "needs_revision"]).limit(500);
  type ShelfRow = { id: string; title: string; status: string; format: string | null; video_asset_id: string | null; render_status: string | null; slide_asset_ids: string[] | null; slides_status: string | null };
  const shelfRows = (undated ?? []) as ShelfRow[];
  const shelfApproved = shelfRows.filter((r) => r.status === "approved");
  // Only a shelf post whose video (or slides) is finished fills a gap: a
  // post is never scheduled with nothing to publish.
  const shelfFinished = shelfApproved.filter((r) => outputState({ format: r.format, hasVideo: Boolean(r.video_asset_id), renderStatus: r.render_status, slideCount: (r.slide_asset_ids ?? []).length, slidesStatus: r.slides_status }).ready);
  report.shelf.approved = shelfApproved.length;
  report.shelf.waiting = shelfRows.filter((r) => r.status === "ready_for_approval").length;
  const deficit = settings.shelfSize - report.shelf.approved - report.shelf.waiting;
  for (let i = 0; i < Math.min(deficit, 4) && Date.now() + 30_000 < deadline; i += 1) {
    const { data: item } = await admin.from("content_items").insert({ brand_id: brand.id, title: "Reserve post", language: brand.primary_language ?? "English", format: "short_video", created_by: brand.created_by }).select("id").single();
    if (!item) break;
    const used = await tryStandIn(item.id as string, brand.created_by, { force: true });
    if (!used.used) {
      await admin.from("content_items").delete().eq("id", item.id);
      report.problems.push("The evergreen bank is empty, so the reserve shelf cannot be stocked; it tops up twice a week.");
      break;
    }
    report.shelf.added.push(used.title ?? "Reserve post");
  }

  // 3. Fill the gaps that are close from the shelf (approved posts only).
  const gaps = gapsToFill(state, now, settings.fillHours);
  // A post the owner has just taken off the calendar (Keep in reserve) is
  // used last, so it is not put straight back on a date.
  const { RESERVE_ACTION, shelfOrder } = await import("./reserve");
  const { data: kept } = shelfFinished.length
    ? await admin.from("audit_logs").select("entity_id").eq("action", RESERVE_ACTION).in("entity_id", shelfFinished.map((r) => r.id)).gte("created_at", new Date(now.getTime() - 3 * 86_400_000).toISOString())
    : { data: [] };
  const shelf = shelfOrder(shelfFinished, new Set(((kept ?? []) as { entity_id: string }[]).map((k) => k.entity_id)));
  // Never a shelf post that repeats a post within two weeks of the gap
  // (published, scheduled or planned): repeats are only kept apart in time.
  const { isRepeat, wordWeights } = await import("./repeats");
  const { data: nearRows } = gaps.length && shelf.length
    ? await admin.from("content_items").select("title, proposed_date").eq("brand_id", brand.id).gte("proposed_date", addDays(gaps[0].date, -14)).lte("proposed_date", addDays(gaps[gaps.length - 1].date, 14)).neq("status", "rejected").limit(2000)
    : { data: [] };
  const near = (nearRows ?? []) as { title: string; proposed_date: string }[];
  const weights = wordWeights([...near.map((r) => r.title), ...shelf.map((r) => r.title)]);
  const clashes = (post: ShelfRow, date: string) => near.some((r) => Math.abs(Date.parse(r.proposed_date) - Date.parse(date)) <= 14 * 86_400_000 && isRepeat(post.title, r.title, weights));
  // Posting times nothing could fill: an alert for the owner when they are close.
  const unfilled: { date: string; count: number }[] = [];
  for (const gap of gaps) {
    for (let n = 0; n < gap.count; n += 1) {
      const at = shelf.findIndex((p) => !clashes(p, gap.date));
      const post = at >= 0 ? shelf.splice(at, 1)[0] : undefined;
      if (!post) {
        report.problems.push(`${gap.date}: a posting time has no scheduled post and the reserve shelf has no approved post with a finished video that does not repeat a post near that day. Approve a reserve post, or schedule one of yours.`);
        unfilled.push({ date: gap.date, count: gap.count - n });
        break;
      }
      await admin.from("content_items").update({ proposed_date: gap.date }).eq("id", post.id);
      near.push({ title: post.title, proposed_date: gap.date });
      const result = await queuePublishing(admin, brand, post.id, "auto");
      if (result.ok) report.filled.push(`${gap.date}: ${result.message.split(".")[0]}`);
      else {
        await admin.from("content_items").update({ proposed_date: null }).eq("id", post.id);
        report.problems.push(`${gap.date}: ${result.message}`);
      }
    }
  }

  report.days = state.map(({ times: _times, ...d }) => ({ ...d, ...dayNeeds(d) }));
  {
    const { raiseAlert, clearAlert } = await import("@/lib/alerts-server");
    const { ALERT_KEYS } = await import("@/lib/alerts");
    const empty = unfilled.reduce((sum, u) => sum + u.count, 0);
    const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    if (empty > 0) {
      await raiseAlert(admin, brand.id, {
        key: ALERT_KEYS.emptySlots,
        title: `${ALERT_KEYS.emptySlots} ${empty} with nothing to post (${[...new Set(unfilled.map((u) => day(u.date)))].join(", ")})`,
        body: "No scheduled post, and the reserve shelf has no approved post with a finished video to fill them. Approve a post (Needs me), schedule one, or keep one in reserve.",
        link: "/needs-me",
        everyHours: 12,
      });
    } else await clearAlert(admin, brand.id, ALERT_KEYS.emptySlots);
  }
  await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: KEEPER_REPORT_ACTION, entity_type: "brand", entity_id: brand.id, details: report });
  if (report.filled.length > 0) {
    await admin.from("notifications").insert({ brand_id: brand.id, type: "approval", title: `Filled ${report.filled.length} empty posting time${report.filled.length === 1 ? "" : "s"} from your reserve shelf`, body: report.filled.join("; ").slice(0, 500), link: "/needs-me" });
  }
  return report;
}

// Runs the keeper for every brand, at most every 30 minutes.
export async function keepAllSlots(admin: SupabaseClient, deadline: number): Promise<number> {
  const { data: last } = await admin.from("audit_logs").select("created_at").eq("action", KEEPER_REPORT_ACTION).order("id", { ascending: false }).limit(1);
  const lastAt = (last?.[0] as { created_at?: string } | undefined)?.created_at;
  if (lastAt && Date.now() - new Date(lastAt).getTime() < 30 * 60_000) return 0;
  const { data: brands } = await admin.from("brands").select("id, created_by, timezone, primary_language");
  let ran = 0;
  for (const brand of (brands ?? []) as Brand[]) {
    if (Date.now() + 60_000 > deadline) break;
    if (await keepSlots(admin, brand, deadline).catch(() => null)) ran += 1;
  }
  return ran;
}
