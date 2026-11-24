import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeRgba, encodePng, previewOn, squareIcon } from "@/lib/media/image-server";
import { analyseLogo, planVariants, recolour, visibleBounds, type LogoFacts } from "@/lib/media/logo-pixels";
import { fetchAssetBytes } from "@/lib/storage/fetch";
import { luminance, parseIdentity, type BrandIdentity } from "./identity";
import { fillMissing, suggestIdentity } from "./suggest";

export type KitSetupReport = {
  brand: string;
  filled: string[];
  logo: { found: boolean; width?: number; height?: number; facts?: LogoFacts; note?: string; set: string[]; errors: string[] };
  // Small pictures of the logo and the versions made, for checking by eye.
  previews?: Record<string, string>;
};

const FIELD = { onDark: "logoOnDarkAssetId", onLight: "logoOnLightAssetId", icon: "iconAssetId" } as const;
const TITLE = { onDark: "Logo for dark backgrounds", onLight: "Logo for light backgrounds", icon: "Logo icon (square)" } as const;
const hexToRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

// Completes a brand's kit on the server: fills every empty part of the
// identity from the brand's own details, and makes the logo versions from its
// logo. The same work as the "Fill in the rest for me" button, without a
// browser. Nothing already set is replaced.
export async function setupBrandKit(admin: SupabaseClient, brandId: string, opts: { preview?: boolean } = {}): Promise<KitSetupReport> {
  const [{ data: brand }, { data: kit }, { data: pillars }] = await Promise.all([
    admin.from("brands").select("name, created_by").eq("id", brandId).maybeSingle(),
    admin.from("brand_kits").select("*").eq("brand_id", brandId).maybeSingle(),
    admin.from("content_pillars").select("name").eq("brand_id", brandId).limit(20),
  ]);
  const report: KitSetupReport = { brand: brand?.name ?? brandId, filled: [], logo: { found: false, set: [], errors: [] } };
  const background = (kit?.background_color as string | undefined) ?? "#04050c";
  const text = (kit?.text_color as string | undefined) ?? "#ffffff";

  const suggestion = suggestIdentity({
    brandName: brand?.name ?? "",
    handle: (kit?.handle as string | null) ?? null,
    pillars: (pillars ?? []).map((p) => String(p.name)),
    background,
    accent: (kit?.accent_color as string | undefined) ?? "#38bdf8",
    text,
    year: new Date().getFullYear(),
  });
  const merged = fillMissing(parseIdentity(kit?.identity), suggestion);
  let identity: BrandIdentity = merged.identity;
  report.filled = merged.filled;

  const logoId = ((kit?.watermark_asset_id as string | null) ?? (kit?.logo_asset_id as string | null)) || null;
  const previews: Record<string, string> = {};
  if (logoId) {
    try {
      const file = await fetchAssetBytes(admin, logoId);
      if (!file) throw new Error("The logo file could not be read from storage.");
      const image = await decodeRgba(file.bytes);
      const facts = analyseLogo(image.data);
      const plan = planVariants(facts);
      report.logo = { found: true, width: image.width, height: image.height, facts, note: plan.note, set: [], errors: [] };
      if (opts.preview) {
        previews.logo_on_dark = await previewOn(file.bytes, "#04050c");
        previews.logo_on_light = await previewOn(file.bytes, "#f8fafc");
      }
      const darkColour = luminance(background) < 0.4 ? background : text;
      const make: Record<keyof typeof FIELD, () => Promise<Buffer>> = {
        onDark: () => encodePng({ ...image, data: recolour(image.data, [255, 255, 255]) }),
        onLight: () => encodePng({ ...image, data: recolour(image.data, hexToRgb(darkColour)) }),
        icon: () => squareIcon(image, visibleBounds(image.data, image.width, image.height) ?? { x: 0, y: 0, w: image.width, h: image.height }),
      };
      for (const kind of ["onDark", "onLight", "icon"] as const) {
        const action = plan[kind];
        if (identity[FIELD[kind]] || action === "skip") continue;
        try {
          let assetId = logoId;
          if (action === "make") {
            const png = await make[kind]();
            const path = `${brandId}/brand-kit/logo-${kind}-${Date.now()}.png`;
            const { error: uploadError } = await admin.storage.from("media").upload(path, png, { contentType: "image/png", upsert: false });
            if (uploadError) throw new Error(uploadError.message);
            const { data: created, error: insertError } = await admin
              .from("media_assets")
              .insert({ brand_id: brandId, kind: "image", title: `${TITLE[kind]} (made from your logo)`, storage_path: path, storage_target_id: null, mime_type: "image/png", size_bytes: png.length, tags: ["brand-kit", "logo"], uploaded_by: brand?.created_by ?? null })
              .select("id")
              .single();
            if (insertError || !created) throw new Error(insertError?.message ?? "Could not record the logo version.");
            assetId = created.id as string;
            if (opts.preview) previews[`made_${kind}`] = await previewOn(png, kind === "onLight" ? "#f8fafc" : "#04050c");
          }
          identity = { ...identity, [FIELD[kind]]: assetId };
          report.logo.set.push(`${TITLE[kind]}: ${action === "make" ? "made" : "your logo as it is"}`);
        } catch (error) {
          report.logo.errors.push(`${TITLE[kind]}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
    } catch (error) {
      report.logo = { found: true, set: [], errors: [error instanceof Error ? error.message : "The logo could not be processed."] };
    }
  }

  if (report.filled.length > 0 || report.logo.set.length > 0) {
    const { error } = await admin.from("brand_kits").upsert({ brand_id: brandId, identity, updated_at: new Date().toISOString() }, { onConflict: "brand_id" });
    if (error) report.logo.errors.push(`Saving the kit: ${error.message}`);
  }
  if (opts.preview) report.previews = previews;
  return report;
}
