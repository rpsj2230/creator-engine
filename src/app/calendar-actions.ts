"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";

// Calendar drag and drop: a post moved to another day by the owner.
// - The new date is the owner's choice: the automatic evening-out of crowded
//   days never moves it back.
// - A scheduled post is scheduled again for its new day (otherwise it would
//   still go out on the old one).
// - When the new day is outside the post's campaign dates, the campaign's
//   dates widen to include it, without asking: the owner moved it on purpose.

type Result = { ok: boolean; message: string };

const UUID = /^[0-9a-f-]{36}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const short = (t: string) => `“${t.length > 60 ? `${t.slice(0, 57)}…` : t}”`;
const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export async function movePostToDay(id: string, date: string): Promise<Result> {
  if (!UUID.test(id) || !DAY.test(date)) return { ok: false, message: "That move could not be read." };
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to change posts." };
  const supabase = await createClient();
  const { dateInZone } = await import("@/lib/content/posting-schedule");
  const today = dateInZone(new Date(), brand.timezone ?? "Asia/Kolkata");
  if (date < today) return { ok: false, message: "That day has passed: choose today or a later day." };

  const { data: post } = await supabase.from("content_items").select("id, title, status, proposed_date, campaign_id").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!post) return { ok: false, message: "That post was not found." };
  const title = String(post.title ?? "");
  if (post.status === "published") return { ok: false, message: `${short(title)} is already published.` };
  if (post.status === "rejected") return { ok: false, message: `${short(title)} is rejected: bring it back first (Posts → Rejected).` };
  if (post.proposed_date === date) return { ok: true, message: "It is already on that day." };

  const { data: jobs } = await supabase.from("publish_jobs").select("id, status").eq("content_id", id).in("status", ["queued", "publishing"]);
  const live = (jobs ?? []) as { id: string; status: string }[];
  if (live.some((j) => j.status === "publishing")) return { ok: false, message: `${short(title)} is being published right now; it cannot move.` };
  const scheduled = live.length > 0;
  if (scheduled && brand.role !== "owner") return { ok: false, message: "Only the owner can move a scheduled post." };

  const { error } = await supabase.from("content_items").update({ proposed_date: date }).eq("id", id).eq("brand_id", brand.id);
  if (error) return { ok: false, message: error.message };
  const user = await getUser();
  const { OWNER_DATE_ACTION } = await import("@/lib/campaigns/calendar-core");
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: OWNER_DATE_ACTION, entity_type: "content_item", entity_id: id, details: { date, from: post.proposed_date, by: "calendar" } });

  const notes: string[] = [];
  // Scheduled: its waiting channel posts are set again for the new day.
  if (scheduled) {
    await supabase.from("publish_jobs").update({ status: "canceled", error: "Moved to another day." }).eq("content_id", id).eq("status", "queued");
    const { queuePublishing } = await import("@/lib/social/queue-publishing");
    const again = await queuePublishing(supabase, brand, id, "auto");
    notes.push(again.ok ? again.message : `It was scheduled before; schedule it again on its page (${again.message}).`);
  }
  // Outside its campaign's dates: the campaign widens to include the day.
  if (post.campaign_id) {
    const { data: c } = await supabase.from("campaigns").select("id, name, starts_on, ends_on").eq("id", post.campaign_id).eq("brand_id", brand.id).maybeSingle();
    const campaign = c as { id: string; name: string; starts_on: string | null; ends_on: string | null } | null;
    if (campaign) {
      const starts = campaign.starts_on && date < campaign.starts_on ? date : campaign.starts_on;
      const ends = campaign.ends_on && date > campaign.ends_on ? date : campaign.ends_on;
      if (starts !== campaign.starts_on || ends !== campaign.ends_on) {
        const { error: cErr } = await supabase.from("campaigns").update({ starts_on: starts, ends_on: ends }).eq("id", campaign.id).eq("brand_id", brand.id);
        if (!cErr) notes.push(`${campaign.name} now runs ${starts ? dayText(starts) : "…"} to ${ends ? dayText(ends) : "…"}.`);
      }
    }
  }
  revalidatePath("/content");
  revalidatePath("/", "layout");
  return { ok: true, message: `Moved ${short(title)} to ${dayText(date)}.${notes.length ? ` ${notes.join(" ")}` : ""}` };
}
