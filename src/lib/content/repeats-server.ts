import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAYBE_REPEAT_AT, parseRepeatCheck, repeatCheckPrompt, repeatOf, repeatPairs, withoutRepeats, wordWeights, type Titled } from "./repeats";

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
export async function dropRepeatIdeas<I extends { id: string; title: string }>(db: SupabaseClient, brandId: string, ideas: I[], opts: { meaning?: boolean } = {}): Promise<{ keep: I[]; dropped: { title: string; like: string }[] }> {
  if (ideas.length === 0) return { keep: [], dropped: [] };
  const posts = await comparablePosts(db, brandId);
  // 1. Same words (free, instant).
  const { keep: byWords, repeats } = withoutRepeats(ideas, posts);
  const dropped = repeats.map((r) => ({ id: r.idea.id, title: r.idea.title, like: r.like.title }));
  // 2. Same meaning in other words: one AI request for the whole batch
  // (about a cent). Without an answer, the word check stands.
  let keep = byWords;
  if (opts.meaning !== false && byWords.length > 0) {
    const found = await meaningRepeats(db, brandId, byWords, posts).catch(() => []);
    const gone = new Set(found.map((f) => f.idea.id));
    keep = byWords.filter((i) => !gone.has(i.id));
    dropped.push(...found.map((f) => ({ id: f.idea.id, title: f.idea.title, like: f.like.title })));
  }
  if (dropped.length > 0) await db.from("ideas").update({ status: "rejected" }).in("id", dropped.map((d) => d.id));
  return { keep, dropped: dropped.map(({ title, like }) => ({ title, like })) };
}

export async function meaningRepeats(db: SupabaseClient, brandId: string, ideas: Titled[], posts: ComparablePost[]): Promise<{ idea: Titled; like: Titled }[]> {
  const { data: brand } = await db.from("brands").select("created_by").eq("id", brandId).maybeSingle();
  const ownerId = (brand as { created_by?: string } | null)?.created_by;
  if (!ownerId) return [];
  // The most relevant existing posts first: upcoming, then the most recent.
  const today = new Date().toISOString().slice(0, 10);
  const shortlist = [...posts].sort((a, b) => Number((b.proposed_date ?? "") >= today) - Number((a.proposed_date ?? "") >= today)).slice(0, 250);
  const { runAgent } = await import("@/lib/ai/gateway");
  const reply = await runAgent({ brandId, ownerId, agentKey: "campaign_strategist", task: "repeat_check", input: repeatCheckPrompt(ideas, shortlist), maxTokens: 1500, budgetMs: 60_000, effort: "low" }).catch(() => null);
  return reply?.ok ? parseRepeatCheck(reply.text, ideas, shortlist) : [];
}

// Pairs the owner said are not repeats ("Keep both"): never shown again.
export const REPEAT_OK_ACTION = "content.repeat_ok";
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// A pair found to be possibly the same post after it was created (its
// script came back from ChatGPT with a title like another post's, or the
// meaning check found the same point in other words): shown to the owner
// under Possible repeats until they keep both or reject one.
export const REPEAT_FLAG_ACTION = "content.repeat_flag";
export async function flagRepeat(db: SupabaseClient, brandId: string, a: string, b: string, by: "words" | "meaning"): Promise<void> {
  if (a === b) return;
  await db.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: REPEAT_FLAG_ACTION, entity_type: "content_item", entity_id: a, details: { pair: [a, b], by } });
}

// Posts that may repeat each other, for the owner to decide (Needs me →
// Possible repeats): each upcoming post (not yet published, dated from
// today) against the other upcoming posts and against what was published in
// the last six months, plus the pairs flagged after creation; except the
// pairs the owner chose to keep.
export async function possibleRepeats(db: SupabaseClient, brandId: string): Promise<[ComparablePost, ComparablePost][]> {
  const [all, { data: kept }, { data: flags }] = await Promise.all([
    comparablePosts(db, brandId),
    db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", REPEAT_OK_ACTION).limit(2000),
    db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", REPEAT_FLAG_ACTION).order("id", { ascending: false }).limit(500),
  ]);
  const pairOf = (r: { details: { pair?: unknown } | null }) => (Array.isArray(r.details?.pair) && r.details.pair.length === 2 ? [String(r.details.pair[0]), String(r.details.pair[1])] : null);
  const keptPairs = new Set(((kept ?? []) as { details: { pair?: unknown } | null }[]).map((r) => { const p = pairOf(r); return p ? pairKey(p[0], p[1]) : ""; }).filter(Boolean));
  const today = new Date().toISOString().slice(0, 10);
  // Posts on the reserve shelf (no date) are left out: they never share a
  // day with anything, and the shelf post that fills an empty posting time
  // is never one that repeats a post near that day (keeper.ts).
  const upcoming = all.filter((p) => p.status !== "published" && Boolean(p.proposed_date) && String(p.proposed_date) >= today);
  const published = all.filter((p) => p.status === "published");
  const weights = wordWeights(all.map((p) => p.title));
  const out = new Map<string, [ComparablePost, ComparablePost]>();
  for (const pair of repeatPairs(upcoming, weights, MAYBE_REPEAT_AT)) out.set(pairKey(pair[0].id, pair[1].id), pair);
  // Against what was already published.
  for (const post of upcoming) {
    const like = published.find((p) => repeatPairs([post, p], weights, MAYBE_REPEAT_AT).length > 0);
    if (like) out.set(pairKey(post.id, like.id), [post, like]);
  }
  // Flagged after creation (ChatGPT scripts, the meaning check).
  const byId = new Map(all.map((p) => [p.id, p]));
  for (const r of (flags ?? []) as { details: { pair?: unknown } | null }[]) {
    const p = pairOf(r);
    if (!p) continue;
    const a = byId.get(p[0]);
    const b = byId.get(p[1]);
    if (a && b && (a.status !== "published" || b.status !== "published")) out.set(pairKey(a.id, b.id), a.status === "published" ? [b, a] : [a, b]);
  }
  return [...out.entries()].filter(([key]) => !keptPairs.has(key)).map(([, pair]) => pair);
}

const NEW_ANGLE_ACTION = "content.new_angle";

// After writing: the title of another post (any campaign, made or planned)
// that this one repeats, when it has not been rewritten for that already
// (once only: a second time it goes to the owner, who sees it under
// Possible repeats). Null when it is not a repeat.
export async function newAngleNeeded(db: SupabaseClient, brandId: string, contentId: string, title: string): Promise<string | null> {
  const others = (await comparablePosts(db, brandId)).filter((p) => p.id !== contentId);
  const like = repeatOf(title, others, wordWeights([title, ...others.map((o) => o.title)]));
  if (!like) return null;
  const { data } = await db.from("audit_logs").select("id").eq("entity_id", contentId).eq("action", NEW_ANGLE_ACTION).limit(1);
  if ((data ?? []).length > 0) return null;
  await db.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: NEW_ANGLE_ACTION, entity_type: "content_item", entity_id: contentId, details: { like: like.title, likeId: like.id } });
  return like.title;
}
