import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { uploadGenerated } from "@/lib/storage";
import { downloadStock, isStockUrl, searchStockDetailed, type StockPhoto } from "./stock";
import { allowedVisuals } from "./visual-rules";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { STOCK_LIBRARY_SUBJECTS, STOCK_TAG, stockIdTag, stockPhotoMeta } from "./stock-library-core";

// Fills the Media library with free stock photographs about the brand's
// topics, so videos can use them as scene pictures without waiting for the
// AI allowance. Each photograph is stored once, with what it shows, its
// licence and its photographer; a photograph already held is never added
// again. Works in batches so each call fits in the server's time.
export async function addStockPhotos(admin: SupabaseClient, brandId: string, opts: { count: number; deadlineMs?: number }): Promise<{ added: { title: string; source: string }[]; skipped: number; searched: string[] }> {
  const deadline = Date.now() + (opts.deadlineMs ?? 230_000);
  const { data: existing } = await admin.from("media_assets").select("tags").eq("brand_id", brandId).contains("tags", [STOCK_TAG]);
  // The Brand Kit's blocked visual words: such photographs are never added.
  const { data: kit } = await admin.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle();
  const blocked = parseIdentity((kit as { identity?: unknown } | null)?.identity).blockedVisuals;
  const have = new Set(((existing ?? []) as { tags: string[] }[]).flatMap((row) => row.tags.filter((t) => t.startsWith("stock:"))));
  const added: { title: string; source: string }[] = [];
  const searched: string[] = [];
  let skipped = 0;

  // A few photographs per subject, round after round, so the set is varied.
  const perRound = 2;
  const found = new Map<string, StockPhoto[]>();
  for (let round = 0; round < 4 && added.length < opts.count; round++) {
    for (const subject of STOCK_LIBRARY_SUBJECTS) {
      if (added.length >= opts.count || Date.now() > deadline) break;
      if (!found.has(subject.query)) {
        const search = await searchStockDetailed(subject.query, {
          pexelsKey: process.env.PEXELS_API_KEY || undefined,
          pixabayKey: process.env.PIXABAY_API_KEY || undefined,
          init: () => ({ next: { revalidate: 86_400 } }) as RequestInit,
        });
        found.set(subject.query, allowedVisuals(search.photos.filter((p) => isStockUrl(p.url)), blocked));
        searched.push(subject.query);
      }
      const fresh = (found.get(subject.query) ?? []).filter((p) => !have.has(stockIdTag(p.id)));
      for (const photo of fresh.slice(round * perRound, round * perRound + perRound)) {
        if (added.length >= opts.count || Date.now() > deadline) break;
        have.add(stockIdTag(photo.id));
        try {
          const { bytes, extension } = await downloadStock(photo);
          const meta = stockPhotoMeta(subject, photo);
          const id = await uploadGenerated(admin, brandId, `stock-${subject.slug}-${added.length + 1}.${extension}`, extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg", bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, null);
          await admin.from("media_assets").update({ title: meta.title, description: meta.description, tags: meta.tags }).eq("id", id);
          added.push({ title: meta.title, source: photo.source });
        } catch {
          skipped += 1;
        }
      }
    }
  }
  return { added, skipped, searched };
}
