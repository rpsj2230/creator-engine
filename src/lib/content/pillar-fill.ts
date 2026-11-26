import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { guessPillar } from "./pillar-guess";

// Posts still to come that have no pillar get one: their campaign's pillar
// when it has one, else one from their own words (see guessPillar). A pillar
// decides the content mix and which collaborators join the post. Run by the
// worker; returns how many posts got a pillar.
export async function fillMissingPillars(admin: SupabaseClient): Promise<number> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const { data: rows } = await admin
    .from("content_items")
    .select("id, brand_id, title, hook, caption, hashtags, campaign_id, proposed_date")
    .is("pillar_id", null)
    .neq("status", "rejected")
    .neq("status", "published")
    .or(`proposed_date.gte.${since},proposed_date.is.null`)
    .limit(300);
  const posts = (rows ?? []) as { id: string; brand_id: string; title: string; hook: string | null; caption: string | null; hashtags: string[] | null; campaign_id: string | null }[];
  if (posts.length === 0) return 0;
  const brands = [...new Set(posts.map((p) => p.brand_id))];
  const [{ data: pillarRows }, { data: campaignRows }] = await Promise.all([
    admin.from("content_pillars").select("id, brand_id, name, parent_id").in("brand_id", brands),
    admin.from("campaigns").select("id, pillar_id").in("brand_id", brands).not("pillar_id", "is", null),
  ]);
  const pillars = (pillarRows ?? []) as { id: string; brand_id: string; name: string; parent_id: string | null }[];
  const campaignPillar = new Map(((campaignRows ?? []) as { id: string; pillar_id: string }[]).map((c) => [c.id, c.pillar_id]));
  let filled = 0;
  for (const post of posts) {
    const id = (post.campaign_id && campaignPillar.get(post.campaign_id)) || guessPillar(post, pillars.filter((p) => p.brand_id === post.brand_id));
    if (!id) continue;
    const { error } = await admin.from("content_items").update({ pillar_id: id }).eq("id", post.id).is("pillar_id", null);
    if (!error) filled += 1;
  }
  return filled;
}
