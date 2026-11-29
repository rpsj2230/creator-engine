import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeImage, type VisionHint } from "@/lib/ai/vision";
import { cleanTags, filenameTags, looksLikeFilename } from "@/lib/ai/vision-core";
import { fetchAssetBytes } from "@/lib/storage/fetch";
import { thumbDataUrl } from "./image-server";
import { isSystemMade } from "./system-media";

export type DescribeReport = {
  brand: string;
  // Brand Kit files that were labelled as what they are (no model needed).
  kitLabelled: string[];
  described: { title: string; model: string; tags: string[]; description: string }[];
  byName: { title: string; reason: string }[];
  failed: { title: string; error: string }[];
  imagesLeft: number;
  // Videos need a frame taken in a browser or by the render worker.
  videosWaiting: number;
};

// The files chosen in the Brand Kit, with what each one is. They are the
// brand's own marks, so they are labelled as such rather than "described".
export const KIT_LABELS: Record<string, { description: string; tags: string[] }> = {
  logo_asset_id: { description: "The brand's main logo, chosen in the Brand Kit.", tags: ["brand-kit", "logo"] },
  watermark_asset_id: { description: "The brand's transparent watermark, placed on every video and slide image.", tags: ["brand-kit", "logo", "watermark"] },
  cover_asset_id: { description: "The brand's cover or banner image, chosen in the Brand Kit.", tags: ["brand-kit", "cover"] },
  avatar_asset_id: { description: "The brand's profile picture, chosen in the Brand Kit.", tags: ["brand-kit", "avatar"] },
};

// Labels the Brand Kit's own files (when they have no description) and returns
// their ids, so they are never sent to a model or counted as waiting.
export async function labelKitAssets(admin: SupabaseClient, brandId: string): Promise<{ ids: string[]; labelled: string[] }> {
  const { data: kit } = await admin.from("brand_kits").select("*").eq("brand_id", brandId).maybeSingle();
  if (!kit) return { ids: [], labelled: [] };
  const ids: string[] = [];
  const labelled: string[] = [];
  const identity = (kit.identity ?? {}) as Record<string, unknown>;
  for (const key of ["logoOnDarkAssetId", "logoOnLightAssetId", "iconAssetId"]) if (typeof identity[key] === "string") ids.push(identity[key] as string);
  for (const [column, label] of Object.entries(KIT_LABELS)) {
    const id = kit[column] as string | null;
    if (!id) continue;
    ids.push(id);
    const { data: asset } = await admin.from("media_assets").select("id, title, description, tags").eq("id", id).maybeSingle();
    if (asset && !asset.description?.trim()) {
      const tags = [...new Set([...((asset.tags ?? []) as string[]), ...label.tags])].slice(0, 20);
      const { error } = await admin.from("media_assets").update({ description: label.description, tags }).eq("id", id);
      if (!error) labelled.push(asset.title as string);
    }
  }
  return { ids: [...new Set(ids)], labelled };
}

// Describes a brand's images that have no description yet, on the server: no
// page has to be open. Each image is saved as soon as it is done, and what is
// learnt about the models (which works, which cannot) carries to the next.
export async function describePendingMedia(admin: SupabaseClient, brandId: string, opts: { limit?: number; deadline?: number } = {}): Promise<DescribeReport> {
  const [{ data: brand }, { data: rows }] = await Promise.all([
    admin.from("brands").select("name, created_by").eq("id", brandId).maybeSingle(),
    admin.from("media_assets").select("id, kind, title, description, tags").eq("brand_id", brandId).in("kind", ["image", "video"]).order("created_at", { ascending: true }).limit(500),
  ]);
  const kit = await labelKitAssets(admin, brandId);
  const kitIds = new Set(kit.ids);
  const report: DescribeReport = { brand: brand?.name ?? brandId, kitLabelled: kit.labelled, described: [], byName: [], failed: [], imagesLeft: 0, videosWaiting: 0 };
  const waiting = ((rows ?? []) as { id: string; kind: string; title: string; description: string | null; tags: string[] | null }[]).filter(
    (a) => !kitIds.has(a.id) && !a.description?.trim() && !isSystemMade(a.tags),
  );
  const images = waiting.filter((a) => a.kind === "image");
  report.videosWaiting = waiting.length - images.length;
  let hint: VisionHint = {};
  let done = 0;
  for (const asset of images.slice(0, opts.limit ?? 6)) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    done++;
    try {
      // AI descriptions can wait: they yield to today's scheduled posts.
      const { checkRead, noteRead } = await import("@/lib/storage/read-budget");
      if (!(await checkRead(asset.id, "background")).ok) break;
      const file = await fetchAssetBytes(admin, asset.id);
      if (!file) throw new Error("The file could not be read from storage.");
      await noteRead(asset.id, "background", { bytes: file.bytes.byteLength });
      const seen = await describeImage({ ownerId: (brand?.created_by as string) ?? "", brandId, dataUrl: await thumbDataUrl(file.bytes), kind: "image", filename: asset.title, hint });
      hint = { prefer: seen.ok ? seen.model : (hint.prefer ?? null), skip: [...new Set([...(hint.skip ?? []), ...seen.failed])] };
      const existing = cleanTags(asset.tags ?? [], 20);
      if (seen.ok) {
        const update: Record<string, unknown> = { tags: cleanTags([...existing, ...seen.tags], 20), description: seen.description };
        if (seen.title && looksLikeFilename(asset.title)) update.title = seen.title;
        const { error } = await admin.from("media_assets").update(update).eq("id", asset.id);
        if (error) throw new Error(error.message);
        report.described.push({ title: (update.title as string | undefined) ?? asset.title, model: seen.model, tags: update.tags as string[], description: seen.description });
      } else {
        const tags = cleanTags([...existing, ...filenameTags(asset.title)], 20);
        if (tags.length > existing.length) await admin.from("media_assets").update({ tags }).eq("id", asset.id);
        report.byName.push({ title: asset.title, reason: seen.reason });
      }
    } catch (error) {
      report.failed.push({ title: asset.title, error: error instanceof Error ? error.message : "failed" });
    }
  }
  report.imagesLeft = Math.max(0, images.length - done) + report.byName.length + report.failed.length;
  return report;
}
