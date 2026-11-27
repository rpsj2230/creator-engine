import type { SupabaseClient } from "@supabase/supabase-js";
import { matchMedia, type MatchPost, type MediaRef } from "./media-match";

// Attaches the owner's best-matching images and clips to a post that was made
// without AI, so its video has real visuals instead of only caption cards.
// Best effort: with no matching media the post is simply left without any, and
// a failure here never stops the post from being prepared.
export async function attachMatchingMedia(client: SupabaseClient, opts: { contentId: string; brandId: string; post: MatchPost }): Promise<number> {
  try {
    const [{ data: media }, { data: kit }] = await Promise.all([
      client.from("media_assets").select("id, kind, title, description, tags").eq("brand_id", opts.brandId).in("kind", ["image", "video"]).order("created_at", { ascending: false }).limit(300),
      client.from("brand_kits").select("logo_asset_id, watermark_asset_id, cover_asset_id, avatar_asset_id").eq("brand_id", opts.brandId).maybeSingle(),
    ]);
    const refs = ((media ?? []) as { id: string; kind: string; title: string; description: string | null; tags: string[] | null }[]).map(
      (m): MediaRef => ({ id: m.id, kind: m.kind, title: m.title ?? "", description: m.description ?? null, tags: m.tags ?? [] }),
    );
    const k = (kit ?? {}) as Record<string, string | null>;
    const ids = matchMedia(opts.post, refs, { exclude: [k.logo_asset_id, k.watermark_asset_id, k.cover_asset_id, k.avatar_asset_id] });
    if (ids.length === 0) return 0;
    // The owner's own choices (and references, footage) stay; only earlier automatic picks are replaced.
    await client.from("content_assets").delete().eq("content_id", opts.contentId).is("role", null);
    const { data: others } = await client.from("content_assets").select("asset_id").eq("content_id", opts.contentId);
    const kept = new Set(((others ?? []) as { asset_id: string }[]).map((r) => r.asset_id));
    const fresh = ids.filter((id) => !kept.has(id));
    if (fresh.length === 0) return 0;
    const { error } = await client.from("content_assets").insert(fresh.map((assetId, index) => ({ content_id: opts.contentId, asset_id: assetId, sort_order: 50 + index })));
    return error ? 0 : fresh.length;
  } catch {
    return 0;
  }
}
