import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAssetBytes } from "@/lib/storage/fetch";
import { renderCover } from "./cover-render";
import { coverSpec, coverStyle, coverText, coverTheme, EMPTY_COVER_SETTINGS, parseCoverSettings, type CoverKey, type CoverSettings, type CoverStyle, type CoverText } from "./covers";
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
