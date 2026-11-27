import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAssetBytes } from "@/lib/storage/fetch";
import { renderCover } from "./cover-render";
import { removeStored, uploadGenerated } from "@/lib/storage";
import { coverSpec, coverStamp, coverStyle, coverText, coverTheme, coversToKeep, EMPTY_COVER_SETTINGS, parseCoverSettings, parseKeptCovers, shouldSetAvatar, type CoverKey, type CoverSettings, type CoverStyle, type CoverText, type KeptCovers } from "./covers";
import { markFor, parseIdentity } from "./identity";

// The words and design the owner chose for the covers are kept as one row of
// the audit log per brand, and replaced when they are saved.
const ACTION = "brand.covers";

export async function readCoverSettings(admin: SupabaseClient, brandId: string): Promise<CoverSettings> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", ACTION).eq("brand_id", brandId).order("id", { ascending: true }).limit(1);
  const details = (data?.[0] as { details?: unknown } | undefined)?.details;
  return details ? parseCoverSettings(details) : EMPTY_COVER_SETTINGS;
}

export async function saveCoverSettings(admin: SupabaseClient, brandId: string, settings: CoverSettings, userId: string | null): Promise<void> {
  const { data } = await admin.from("audit_logs").select("id").eq("action", ACTION).eq("brand_id", brandId).order("id", { ascending: true }).limit(1);
  const row = data?.[0] as { id: number } | undefined;
  if (row) await admin.from("audit_logs").update({ details: settings, actor_id: userId }).eq("id", row.id);
  else await admin.from("audit_logs").insert({ brand_id: brandId, actor_id: userId, actor_type: userId ? "user" : "system", action: ACTION, entity_type: "brand", entity_id: brandId, details: settings });
}

export type CoverFacts = { settings: CoverSettings; text: CoverText; colors: { background: string | null; accent: string | null; text: string | null; secondary: string | null }; logoAssetId: string | null };

// What the covers are drawn from: the Brand Kit, the pillars and the owner's
// choices. `db` reads the brand's own rows; `admin` reads the saved choices.
export async function coverFacts(db: SupabaseClient, admin: SupabaseClient, brand: { id: string; name: string }): Promise<CoverFacts> {
  const [{ data: kit }, { data: pillars }, settings] = await Promise.all([
    db.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
    db.from("content_pillars").select("name, target_share, sort_order, parent_id").eq("brand_id", brand.id).order("target_share", { ascending: false }).order("sort_order", { ascending: true }).limit(40),
    readCoverSettings(admin, brand.id),
  ]);
  const k = (kit ?? {}) as { background_color?: string | null; accent_color?: string | null; text_color?: string | null; tagline?: string | null; handle?: string | null; logo_asset_id?: string | null; watermark_asset_id?: string | null; identity?: unknown };
  const identity = parseIdentity(k.identity);
  // The main pillars first, then their sub-topics, so three topics can be
  // shown even when the brand has only two main pillars.
  const rows = (pillars ?? []) as { name: string; parent_id: string | null }[];
  const ordered = [...rows.filter((p) => !p.parent_id), ...rows.filter((p) => p.parent_id)];
  const text = coverText(settings, { name: brand.name, tagline: k.tagline, handle: k.handle, mission: identity.mission, pillars: ordered.map((p) => p.name) });
  // The logo always sits on a dark disc, so the version made for dark
  // backgrounds is used; the square mark is preferred when there is one.
  const logoAssetId = identity.logoOnDarkAssetId ?? identity.iconAssetId ?? markFor("#000000", identity, k);
  return { settings, text, colors: { background: k.background_color ?? null, accent: k.accent_color ?? null, text: k.text_color ?? null, secondary: identity.secondaryColor }, logoAssetId };
}

async function logoDataUrl(db: SupabaseClient, assetId: string | null): Promise<string | null> {
  if (!assetId) return null;
  try {
    const file = await fetchAssetBytes(db, assetId);
    // Only pictures the drawing can use, and none so large it would stall it.
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.mime) || file.bytes.byteLength > 6_000_000) return null;
    return `data:${file.mime};base64,${Buffer.from(file.bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

// One finished cover as a PNG response.
export async function coverImage(db: SupabaseClient, admin: SupabaseClient, brand: { id: string; name: string }, opts: { key: CoverKey; style?: string | null; topic?: number | null; download?: boolean }): Promise<Response> {
  const facts = await coverFacts(db, admin, brand);
  const style: CoverStyle = opts.style ? coverStyle(opts.style) : facts.settings.style;
  const spec = coverSpec(opts.key);
  const topic = opts.key === "highlight" && opts.topic !== null && opts.topic !== undefined ? (facts.text.topics[opts.topic] ?? null) : null;
  const name = topic ? spec.file.replace(".png", `-${opts.topic! + 1}.png`) : spec.file;
  return renderCover(
    { spec, theme: coverTheme(style, facts.colors), text: facts.text, logo: await logoDataUrl(db, facts.logoAssetId), topic },
    { "Cache-Control": "private, max-age=120", ...(opts.download ? { "Content-Disposition": `attachment; filename="${name}"` } : {}) },
  );
}

// ------------------------------------------------------------------ kept in the kit
const KEPT_ACTION = "brand.covers_kept";

export async function readKeptCovers(admin: SupabaseClient, brandId: string): Promise<KeptCovers | null> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", KEPT_ACTION).eq("brand_id", brandId).order("id", { ascending: true }).limit(1);
  return parseKeptCovers((data?.[0] as { details?: unknown } | undefined)?.details);
}

export type KeepResult = { kept: number; coverSet: boolean; avatarSet: boolean; avatarLeft: boolean };

// Draws every cover and keeps it in the Brand Kit: the pictures go into the
// Media library marked as the kit's own (so they are never offered as a scene
// picture for a post), the kit's "Cover / banner" becomes the YouTube banner,
// and its profile picture becomes the drawn one unless the owner chose a
// picture of their own. Covers kept before are replaced, not piled up.
export async function keepCoversInKit(admin: SupabaseClient, brand: { id: string; name: string }, userId: string | null): Promise<KeepResult> {
  const facts = await coverFacts(admin, admin, brand);
  const style = facts.settings.style;
  const theme = coverTheme(style, facts.colors);
  const logo = await logoDataUrl(admin, facts.logoAssetId);
  const before = await readKeptCovers(admin, brand.id);

  const files: Record<string, string> = {};
  for (const item of coversToKeep(facts.text.topics)) {
    const spec = coverSpec(item.cover);
    const picture = await renderCover({ spec, theme, text: facts.text, logo, topic: item.topic !== null ? (facts.text.topics[item.topic] ?? null) : null });
    const id = await uploadGenerated(admin, brand.id, item.file, "image/png", await picture.arrayBuffer(), userId);
    await admin
      .from("media_assets")
      .update({ title: `${brand.name}: ${item.title}`.slice(0, 190), description: `${item.title}, drawn from the Brand Kit (${style} design). ${spec.where}`.slice(0, 900), tags: ["brand-kit", "cover", item.key], width: spec.width, height: spec.height })
      .eq("id", id);
    files[item.key] = id;
  }

  // The kit points at the new pictures.
  const { data: kit } = await admin.from("brand_kits").select("cover_asset_id, avatar_asset_id").eq("brand_id", brand.id).maybeSingle();
  const current = (kit ?? {}) as { cover_asset_id?: string | null; avatar_asset_id?: string | null };
  const setAvatar = shouldSetAvatar(current.avatar_asset_id, before) && Boolean(files.profile);
  const values: Record<string, unknown> = { brand_id: brand.id, cover_asset_id: files.youtube ?? null, updated_at: new Date().toISOString() };
  if (setAvatar) values.avatar_asset_id = files.profile;
  if (userId) values.updated_by = userId;
  const { error } = await admin.from("brand_kits").upsert(values, { onConflict: "brand_id" });
  if (error) throw new Error(error.message);

  // What was kept before is removed, file and all.
  for (const oldId of Object.values(before?.files ?? {})) {
    if (Object.values(files).includes(oldId)) continue;
    try {
      const { data: old } = await admin.from("media_assets").select("storage_path, storage_target_id, external_id, tags").eq("id", oldId).eq("brand_id", brand.id).maybeSingle();
      const tags = ((old as { tags?: string[] } | null)?.tags ?? []) as string[];
      // Only a picture this page made is ever deleted.
      if (!old || !tags.includes("brand-kit") || !tags.includes("cover")) continue;
      await removeStored(admin, brand.id, old as { storage_path: string | null; storage_target_id: string | null; external_id: string | null });
      await admin.from("media_assets").delete().eq("id", oldId).eq("brand_id", brand.id);
    } catch {
      // An old picture that cannot be removed is left in the library.
    }
  }

  const details: KeptCovers = { at: new Date().toISOString(), stamp: coverStamp(style, facts.text, facts.colors, facts.logoAssetId), style, files };
  const { data: row } = await admin.from("audit_logs").select("id").eq("action", KEPT_ACTION).eq("brand_id", brand.id).order("id", { ascending: true }).limit(1);
  const existing = row?.[0] as { id: number } | undefined;
  if (existing) await admin.from("audit_logs").update({ details, actor_id: userId }).eq("id", existing.id);
  else await admin.from("audit_logs").insert({ brand_id: brand.id, actor_id: userId, actor_type: userId ? "user" : "system", action: KEPT_ACTION, entity_type: "brand", entity_id: brand.id, details });
  return { kept: Object.keys(files).length, coverSet: Boolean(files.youtube), avatarSet: setAvatar, avatarLeft: !setAvatar };
}
