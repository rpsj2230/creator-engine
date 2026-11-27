import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { guessPillar } from "./pillar-guess";

type NewPost = { brand_id: string; title: string; pillar_id?: string | null; campaign_id?: string | null; hook?: string | null; caption?: string | null; hashtags?: string[] | null };

// Every post gets its pillar when it is created: the one given (the idea's,
// or chosen by the owner), else its campaign's, else one read from its own
// words (guessPillar, no AI). A pillar decides the content mix and which
// collaborators join the post. Used by every place that creates posts.
export async function withPillars<T extends NewPost>(db: SupabaseClient, rows: T[]): Promise<T[]> {
  const missing = rows.filter((r) => !r.pillar_id);
  if (missing.length === 0) return rows;
  const brands = [...new Set(missing.map((r) => r.brand_id))];
  const campaignIds = [...new Set(missing.map((r) => r.campaign_id).filter((x): x is string => Boolean(x)))];
  const [{ data: pillarRows }, { data: campaignRows }] = await Promise.all([
    db.from("content_pillars").select("id, brand_id, name, parent_id").in("brand_id", brands),
    campaignIds.length ? db.from("campaigns").select("id, pillar_id").in("id", campaignIds) : Promise.resolve({ data: [] }),
  ]);
  const pillars = (pillarRows ?? []) as { id: string; brand_id: string; name: string; parent_id: string | null }[];
  const campaignPillar = new Map(((campaignRows ?? []) as { id: string; pillar_id: string | null }[]).map((c) => [c.id, c.pillar_id]));
  return rows.map((r) => {
    if (r.pillar_id) return r;
    const id = (r.campaign_id ? campaignPillar.get(r.campaign_id) : null) || guessPillar(r, pillars.filter((p) => p.brand_id === r.brand_id));
    return id ? { ...r, pillar_id: id } : r;
  });
}

export async function withPillar<T extends NewPost>(db: SupabaseClient, row: T): Promise<T> {
  return (await withPillars(db, [row]))[0];
}

// Once, for posts made before every place set a pillar: the posts not yet
// published that have none get one the same way. Returns what was (or, with
// dry, would be) set.
export async function fillMissingPillars(admin: SupabaseClient, opts: { dry?: boolean } = {}): Promise<{ id: string; title: string; pillar: string | null }[]> {
  const { data: rows } = await admin
    .from("content_items")
    .select("id, brand_id, title, hook, caption, hashtags, campaign_id, pillar_id")
    .is("pillar_id", null)
    .not("status", "in", "(rejected,published)")
    .limit(1000);
  const posts = (rows ?? []) as (NewPost & { id: string })[];
  if (posts.length === 0) return [];
  const filled = await withPillars(admin, posts);
  const { data: names } = await admin.from("content_pillars").select("id, name").in("id", [...new Set(filled.map((p) => p.pillar_id).filter((x): x is string => Boolean(x)))]);
  const nameOf = new Map(((names ?? []) as { id: string; name: string }[]).map((n) => [n.id, n.name]));
  const out: { id: string; title: string; pillar: string | null }[] = [];
  for (const post of filled) {
    out.push({ id: post.id, title: post.title, pillar: post.pillar_id ? (nameOf.get(post.pillar_id) ?? null) : null });
    if (!opts.dry && post.pillar_id) await admin.from("content_items").update({ pillar_id: post.pillar_id }).eq("id", post.id).is("pillar_id", null);
  }
  return out;
}
