import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAYBE_REPEAT_AT, repeatPairs, withoutRepeats, wordWeights } from "./repeats";

export type ComparablePost = { id: string; title: string; status: string; proposed_date: string | null; campaign_id: string | null };

// The brand's posts an idea must not repeat: everything not rejected made in
// the last six months, and everything dated from today on, in any campaign.
export async function comparablePosts(db: SupabaseClient, brandId: string): Promise<ComparablePost[]> {
  const since = new Date(Date.now() - 183 * 86_400_000).toISOString();
  const today = new Date().toISOString().slice(0, 10);
  const [recent, upcoming] = await Promise.all([
    db.from("content_items").select("id, title, status, proposed_date, campaign_id").eq("brand_id", brandId).neq("status", "rejected").gte("created_at", since).limit(1500),
    db.from("content_items").select("id, title, status, proposed_date, campaign_id").eq("brand_id", brandId).neq("status", "rejected").gte("proposed_date", today).limit(1500),
  ]);
  const byId = new Map<string, ComparablePost>();
  for (const row of [...((recent.data ?? []) as ComparablePost[]), ...((upcoming.data ?? []) as ComparablePost[])]) byId.set(row.id, row);
  return [...byId.values()];
}

// Ideas about to become posts, without those that repeat an existing post or
// an idea earlier in the list. The repeats are marked rejected, so they are
// never planned again. Returns the ideas to plan, in their order.
export async function dropRepeatIdeas<I extends { id: string; title: string }>(db: SupabaseClient, brandId: string, ideas: I[]): Promise<{ keep: I[]; dropped: { title: string; like: string }[] }> {
  if (ideas.length === 0) return { keep: [], dropped: [] };
  const posts = await comparablePosts(db, brandId);
  const { keep, repeats } = withoutRepeats(ideas, posts);
  if (repeats.length > 0) await db.from("ideas").update({ status: "rejected" }).in("id", repeats.map((r) => r.idea.id));
  return { keep, dropped: repeats.map((r) => ({ title: r.idea.title, like: r.like.title })) };
}

// Upcoming posts that may repeat each other, for the owner to decide (Needs
// me → Possible repeats): not yet published, dated from today or undated.
export async function possibleRepeats(db: SupabaseClient, brandId: string): Promise<[ComparablePost, ComparablePost][]> {
  const all = await comparablePosts(db, brandId);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = all.filter((p) => p.status !== "published" && (!p.proposed_date || p.proposed_date >= today));
  return repeatPairs(upcoming, wordWeights(all.map((p) => p.title)), MAYBE_REPEAT_AT);
}
