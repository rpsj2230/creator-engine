import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseChoice, parsePresenter, type PresenterChoice, type PresenterSettings } from "./presenter-core";

// Reading and saving the presenter settings, which live in the Brand Kit's
// identity document (see presenter-core.ts for the rules).

export async function loadPresenter(admin: SupabaseClient, brandId: string): Promise<PresenterSettings> {
  const { data } = await admin.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle();
  const raw = (data as { identity?: unknown } | null)?.identity;
  return parsePresenter(raw && typeof raw === "object" ? (raw as Record<string, unknown>).presenter : null);
}

// Changes the presenter settings and nothing else of the identity: the
// document is read, the change applied to the latest settings, and written
// back only if no one saved it meanwhile (otherwise read and tried again), so
// a worker finishing a look and the owner saving Settings never undo each other.
export async function updatePresenter(admin: SupabaseClient, brandId: string, change: (p: PresenterSettings) => PresenterSettings): Promise<PresenterSettings> {
  for (let attempt = 1; ; attempt += 1) {
    const { data, error } = await admin.from("brand_kits").select("identity, updated_at").eq("brand_id", brandId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Save the Brand Kit once first.");
    const row = data as { identity?: unknown; updated_at?: string | null };
    const raw = (row.identity && typeof row.identity === "object" ? row.identity : {}) as Record<string, unknown>;
    const next = change(parsePresenter(raw.presenter));
    let query = admin.from("brand_kits").update({ identity: { ...raw, presenter: next }, updated_at: new Date().toISOString() }).eq("brand_id", brandId);
    query = row.updated_at ? query.eq("updated_at", row.updated_at) : query.is("updated_at", null);
    const { data: saved, error: saveError } = await query.select("brand_id");
    if (saveError) throw new Error(saveError.message);
    if ((saved ?? []).length > 0) return next;
    if (attempt >= 4) throw new Error("The Brand Kit kept changing; try again.");
  }
}

// Adds a tag to a stored file (keeping its other tags).
export async function tagAsset(admin: SupabaseClient, assetId: string, tag: string): Promise<void> {
  const { data } = await admin.from("media_assets").select("tags").eq("id", assetId).maybeSingle();
  const tags = ((data as { tags?: string[] | null } | null)?.tags ?? []).filter((t) => t !== tag);
  await admin.from("media_assets").update({ tags: [...tags, tag] }).eq("id", assetId);
}

// Does this stored file carry the tag?
export async function assetHasTag(admin: SupabaseClient, assetId: string | null | undefined, tag: string): Promise<boolean> {
  if (!assetId) return false;
  const { data } = await admin.from("media_assets").select("tags").eq("id", assetId).maybeSingle();
  return ((data as { tags?: string[] | null } | null)?.tags ?? []).includes(tag);
}

// A post's own presenter choice (migration 0039). Until that migration is
// run the column does not exist, and every post follows the settings.
export async function postPresenterChoice(admin: SupabaseClient, contentId: string): Promise<PresenterChoice> {
  const { data, error } = await admin.from("content_items").select("presenter").eq("id", contentId).maybeSingle();
  if (error) return null;
  return parseChoice((data as { presenter?: unknown } | null)?.presenter);
}

// The same for many posts at once (an empty map before migration 0039).
export async function postPresenterChoices(admin: SupabaseClient, ids: string[]): Promise<Map<string, PresenterChoice>> {
  const out = new Map<string, PresenterChoice>();
  if (ids.length === 0) return out;
  const { data, error } = await admin.from("content_items").select("id, presenter").in("id", ids);
  if (error) return out;
  for (const row of (data ?? []) as { id: string; presenter?: unknown }[]) out.set(row.id, parseChoice(row.presenter));
  return out;
}
