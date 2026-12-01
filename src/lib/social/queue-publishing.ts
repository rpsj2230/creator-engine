import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dateInZone, extraSlotOn, formatInZone, nextFreeSlot, parseSchedule, slotFor, zonedToUtc, zoneLabel, type PostingSchedule } from "@/lib/content/posting-schedule";
import { normalizePlatform, PLATFORM_LABEL, type SocialPlatform } from "@/lib/social/core";
import { channelsThatTake, effectiveChannels, partsFor } from "@/lib/content/default-channels";
import { hasSlides } from "@/lib/media/slides-queue";
import { readDefaultChannels } from "@/lib/content/default-channels-server";

// Putting an approved post in the publishing queue. Shared by the Schedule and
// Publish now buttons and by the background gap filler, so both follow the
// same channel rules and posting times.

export async function brandSchedule(db: SupabaseClient, brandId: string, timezone: string | null | undefined): Promise<PostingSchedule> {
  const { data } = await db.from("brands").select("posting_schedule").eq("id", brandId).maybeSingle();
  return parseSchedule((data as { posting_schedule?: unknown } | null)?.posting_schedule ?? null, timezone ?? "Asia/Singapore");
}

// "date": the owner scheduled it from the post itself, so it stays on its
// date (an extra time that day when the usual times are taken).
export type QueueMode = "now" | "slot" | "auto" | "date";
export type QueueResult = { ok: false; message: string } | { ok: true; runNow: boolean; count: number; message: string };
type ActiveBrand = { id: string; timezone?: string | null };

export async function queuePublishing(supabase: SupabaseClient, brand: ActiveBrand, id: string, mode: QueueMode): Promise<QueueResult> {
  const { data: item } = await supabase
    .from("content_items")
    .select("status, title, platforms, proposed_date, video_asset_id, render_status, format")
    .eq("id", id)
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (!item) return { ok: false, message: "Content not found." };
  // A published post can still go to the channels it has not reached (ones
  // cancelled, failed or added later); it is never sent twice to the others.
  if (item.status !== "approved" && item.status !== "published") return { ok: false, message: "Approve the post before scheduling it to publish." };
  // A carousel or image post publishes its slide images; anything else its video.
  const { data: slideRow } = await supabase.from("content_items").select("slide_asset_ids").eq("id", id).maybeSingle();
  const hasSlideImages = Array.isArray(slideRow?.slide_asset_ids) && slideRow.slide_asset_ids.length > 0;
  // A carousel or image post goes out as its images only: a video made from
  // its slides (as earlier versions did) is never sent.
  const slidePost = hasSlides(item.format);
  const hasOwnVideo = !slidePost && Boolean(item.video_asset_id);
  // A video still being made counts: each channel that takes it waits for it.
  const videoComing = !slidePost && !item.video_asset_id && ["voicing", "voiced", "rendering"].includes(String(item.render_status ?? ""));
  if (!hasOwnVideo && !videoComing && !hasSlideImages) return { ok: false, message: slidePost ? "Create the slide images before scheduling it to publish." : "Create the video before scheduling it to publish." };

  const [{ data: conns }, defaults] = await Promise.all([
    supabase.from("social_connections").select("platform").eq("brand_id", brand.id).eq("enabled", true),
    readDefaultChannels(supabase, brand.id),
  ]);
  const connected = new Set((conns ?? []).map((c) => c.platform as string));
  // A post with no channels ticked goes to the brand's default channels.
  const chosen = effectiveChannels((item.platforms ?? []) as string[], defaults);
  const named = [...new Set(chosen.map((p) => normalizePlatform(p)).filter((p): p is SocialPlatform => p !== null))];
  const notConnected = named.filter((p) => !connected.has(p));
  // Each channel takes only what it can: a post of slide images cannot go to
  // YouTube without a video, Instagram takes at most ten images.
  const slideCount = hasSlideImages ? (slideRow!.slide_asset_ids as string[]).length : 0;
  const shape = {
    hasVideo: hasOwnVideo || videoComing,
    slideCount,
    asSlides: hasSlideImages && hasSlides(item.format),
    wide: item.format === "long_video",
    alsoVideo: false,
  };
  const fit = channelsThatTake(named.filter((p) => connected.has(p)), shape);
  const wanted = fit.ok;
  const leftOut = [
    ...fit.skipped.map((s) => `${PLATFORM_LABEL[s.platform]}: ${s.reason}`),
    ...notConnected.map((p) => `${PLATFORM_LABEL[p]}: not connected`),
  ];
  const leftOutNote = leftOut.length ? ` Not sent to ${leftOut.join("; ")}.` : "";
  if (wanted.length === 0) return { ok: false, message: `No channel can take this post.${leftOutNote || " Connect YouTube, Facebook, Instagram or LinkedIn in Channels."}` };
  // A channel that has already published the post is never sent it twice:
  // rescheduling after one channel failed retries only the ones still owed.
  const { data: already } = await supabase.from("publish_jobs").select("platform").eq("content_id", id).eq("status", "published");
  const done = new Set((already ?? []).map((row) => row.platform as string));
  const owed = wanted.filter((platform) => !done.has(platform));
  if (owed.length === 0) return { ok: true, runNow: false, count: 0, message: `Already published on ${wanted.map((p) => PLATFORM_LABEL[p]).join(", ")}. Nothing more to send.` };

  // The moment is taken from the brand's posting schedule: the audience's own
  // time zone and the best free slot on that day.
  const schedule = await brandSchedule(supabase, brand.id, brand.timezone);
  const nowAt = new Date();
  let when: Date | null = null; // null: at once
  // The first posting time of the post's day that no other scheduled post has.
  // A day whose times are all taken never gets a second post at the same
  // time: the post moves to the next free posting time instead.
  let dayFull = false;
  let extraTime = false;
  const askedDate = item.proposed_date;
  if (mode !== "now" && item.proposed_date) {
    const { data: sameDay } = await supabase.from("content_items").select("id").eq("brand_id", brand.id).eq("proposed_date", item.proposed_date).neq("id", id);
    const others = ((sameDay ?? []) as { id: string }[]).map((r) => r.id);
    const { data: jobs } = others.length ? await supabase.from("publish_jobs").select("content_id, scheduled_at").in("content_id", others).in("status", ["queued", "running", "published"]) : { data: [] };
    const takenTimes = new Set(((jobs ?? []) as { scheduled_at: string | null }[]).map((j) => (j.scheduled_at ?? "").slice(0, 16)));
    const day = new Date(`${item.proposed_date}T12:00:00Z`).getUTCDay();
    const count = (day === 0 || day === 6 ? schedule.weekendTimes : schedule.weekdayTimes).length;
    let anyAhead = false;
    // A time the owner chose for this post on this day (New post): kept as it is.
    const { OWNER_TIME_ACTION } = await import("@/lib/content/new-post-core");
    const { data: chosen } = await supabase.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", OWNER_TIME_ACTION).eq("entity_id", id).order("id", { ascending: false }).limit(1);
    const pick = ((chosen ?? [])[0] as { details?: { date?: string; time?: string } } | undefined)?.details;
    if (pick && pick.date === item.proposed_date && pick.time && /^\d{2}:\d{2}$/.test(pick.time)) {
      const at = zonedToUtc(item.proposed_date, pick.time, schedule.timezone);
      if (at.getTime() > nowAt.getTime()) {
        when = at;
        anyAhead = true;
      }
    }
    for (let i = 0; i < count && !when; i += 1) {
      const at = slotFor(schedule, item.proposed_date, i).at;
      if (at.getTime() <= nowAt.getTime()) continue;
      anyAhead = true;
      if (!takenTimes.has(at.toISOString().slice(0, 16))) {
        when = at;
        break;
      }
    }
    dayFull = anyAhead && !when;
    // The owner chose this day: an extra time on it, not another day.
    if (dayFull && mode === "date") {
      const extra = extraSlotOn(schedule, item.proposed_date, takenTimes, nowAt);
      if (extra) {
        when = extra;
        dayFull = false;
        extraTime = true;
      }
    }
  }
  if ((mode === "auto" || mode === "date" || dayFull) && !when) {
    // No date, or its date has passed: the next posting time no other post has.
    const today = dateInZone(nowAt, schedule.timezone);
    const { data: upcoming } = await supabase.from("content_items").select("id, proposed_date").eq("brand_id", brand.id).gte("proposed_date", today).neq("id", id).in("status", ["approved", "published", "ready_for_approval", "in_review", "draft", "needs_revision"]).limit(500);
    const taken = new Map<string, number>();
    for (const row of (upcoming ?? []) as { proposed_date: string }[]) taken.set(row.proposed_date, (taken.get(row.proposed_date) ?? 0) + 1);
    const free = nextFreeSlot(schedule, nowAt, taken);
    when = free.at;
    if (free.date !== item.proposed_date) await supabase.from("content_items").update({ proposed_date: free.date }).eq("id", id).eq("brand_id", brand.id);
  }
  const whenLabel = when ? `${formatInZone(when, schedule.timezone)} (${zoneLabel(schedule.timezone, when)})` : "now";
  // The post's earlier progress on a channel is kept (a carousel already out
  // there is not sent again when only its video failed).
  const rows = owed.map((platform) => ({ brand_id: brand.id, content_id: id, platform, scheduled_at: (when ?? nowAt).toISOString(), status: "queued", error: null }));
  const { error } = await supabase.from("publish_jobs").upsert(rows, { onConflict: "content_id,platform" });
  if (error) {
    if (error.code === "23514" && owed.includes("linkedin")) return { ok: false, message: "LinkedIn needs a one-time database update: run supabase/migrations/0029_linkedin.sql in Supabase → SQL Editor, then schedule again." };
    return { ok: false, message: error.message };
  }
  const both = owed.filter((platform) => {
    const parts = partsFor(platform, shape);
    return parts.slides && parts.video;
  });
  const twoPosts = both.length > 0 ? ` ${both.map((p) => PLATFORM_LABEL[p]).join(", ")} get${both.length === 1 ? "s" : ""} the carousel and its video as two posts.` : "";
  const waiting = videoComing ? " The video is still being made; it goes out as soon as it is ready." : "";
  const skipped = done.size > 0 ? ` Already published on ${[...done].map((p) => (p in PLATFORM_LABEL ? PLATFORM_LABEL[p as SocialPlatform] : p)).join(", ")}, so not sent again.` : "";
  const channels = owed.map((p) => PLATFORM_LABEL[p]).join(", ");
  const dayNote = extraTime
    ? " That day's usual posting times were taken by other posts, so it goes at an extra time the same day."
    : mode === "date" && askedDate && when && dateInZone(when, schedule.timezone) !== askedDate
      ? ` ${askedDate} had no posting time left (or has passed), so it takes the next free one.`
      : "";
  return when
    ? { ok: true, runNow: false, count: owed.length, message: `Scheduled to publish on ${channels}: ${whenLabel}.${dayNote}${twoPosts}${waiting}${skipped}${leftOutNote}` }
    : { ok: true, runNow: true, count: owed.length, message: `Publishing now to ${channels}.${twoPosts}${waiting} This page shows each channel as it goes out; a video can take a minute or two.${skipped}${leftOutNote}` };
}
