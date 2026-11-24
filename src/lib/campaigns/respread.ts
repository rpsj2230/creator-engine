import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { defaultWindow, spreadDates } from "./schedule";

// Moves a campaign's posts that are not approved yet onto its dates, at most
// three a day, in their current order. Approved and published posts keep
// their dates (they are already scheduled or out).
export async function respreadCampaignPosts(db: SupabaseClient, brandId: string, campaignId: string, window: { start: string | null; end: string | null }): Promise<number> {
  const { start, end } = defaultWindow(new Date(), window.start, window.end);
  const { data } = await db
    .from("content_items")
    .select("id")
    .eq("brand_id", brandId)
    .eq("campaign_id", campaignId)
    .not("status", "in", "(approved,published,rejected)")
    .order("proposed_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  const posts = (data ?? []) as { id: string }[];
  const dates = spreadDates(start, end, posts.length);
  for (const [index, post] of posts.entries()) await db.from("content_items").update({ proposed_date: dates[index] }).eq("id", post.id).eq("brand_id", brandId);
  return posts.length;
}
