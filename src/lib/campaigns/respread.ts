import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { defaultWindow } from "./schedule";
import { datesForPosts } from "./calendar";
import { onReleaseCalendar } from "@/lib/content/series";

// Moves a campaign's posts that are not approved yet onto its dates, in
// their current order, around the posts already on the calendar from other
// campaigns (a day never holds more than its posting times). Approved and
// published posts keep their dates (they are already scheduled or out), and
// so do a course's episodes (the course runs on its own fixed rhythm).
export async function respreadCampaignPosts(db: SupabaseClient, brandId: string, campaignId: string, window: { start: string | null; end: string | null }): Promise<number> {
  const { start, end } = defaultWindow(new Date(), window.start, window.end);
  const { data } = await db
    .from("content_items")
    .select("id, title")
    .eq("brand_id", brandId)
    .eq("campaign_id", campaignId)
    .not("status", "in", "(approved,published,rejected)")
    .order("proposed_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  const posts = ((data ?? []) as { id: string; title: string }[]).filter((p) => !onReleaseCalendar(p.title));
  const dates = await datesForPosts(db, { id: brandId }, start, end, posts.length, posts.map((p) => p.id));
  for (const [index, post] of posts.entries()) await db.from("content_items").update({ proposed_date: dates[index] }).eq("id", post.id).eq("brand_id", brandId);
  return posts.length;
}
