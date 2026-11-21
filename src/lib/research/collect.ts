import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchFeed } from "./feed";

export type CollectResult = { sources: number; failed: number; added: number };

// Collects new items from every enabled source of one brand. Works with the
// owner's session (button) and with the service role (daily schedule).
export async function collectForBrand(supabase: SupabaseClient, brandId: string): Promise<CollectResult> {
  const { data: sources, error } = await supabase.from("research_sources").select("id, url").eq("brand_id", brandId).eq("enabled", true);
  if (error) throw new Error(error.message);
  const result: CollectResult = { sources: sources?.length ?? 0, failed: 0, added: 0 };

  for (const source of sources ?? []) {
    const now = new Date().toISOString();
    try {
      const items = (await fetchFeed(source.url)).slice(0, 40);
      const { data: inserted, error: insertError } = await supabase
        .from("research_items")
        .upsert(
          items.map((item) => ({
            brand_id: brandId,
            source_id: source.id,
            title: item.title,
            url: item.url,
            summary: item.summary,
            published_at: item.publishedAt,
          })),
          { onConflict: "brand_id,url", ignoreDuplicates: true },
        )
        .select("id");
      if (insertError) throw new Error(insertError.message);
      result.added += inserted?.length ?? 0;
      await supabase.from("research_sources").update({ last_fetched_at: now, last_status: "ok", last_error: null }).eq("id", source.id);
    } catch (error) {
      result.failed += 1;
      const message = error instanceof Error ? error.message : "Unknown error";
      await supabase.from("research_sources").update({ last_fetched_at: now, last_status: "error", last_error: message.slice(0, 300) }).eq("id", source.id);
    }
  }
  return result;
}
