import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CLIP_BLOCK_ACTION, CLIP_MAX_AGE_DAYS, CLIP_USED_ACTION, clipsToAvoid, libraryClips, type ClipRow, type ClipUse, type LibraryClip } from "./clip-library-core";

// Reads and writes the stock clip library (see clip-library-core.ts). The
// records are rows in audit_logs: one per clip a video used, and one per clip
// the owner blocked.

// A finished video's clips replace whatever that post used before (a re-made
// video keeps only its new clips). Records older than the library keeps are
// cleared at the same time.
export async function recordClipUses(admin: SupabaseClient, brandId: string, contentId: string, uses: ClipUse[]): Promise<void> {
  await admin.from("audit_logs").delete().eq("brand_id", brandId).eq("action", CLIP_USED_ACTION).eq("entity_id", contentId);
  const at = new Date().toISOString();
  if (uses.length > 0) {
    await admin.from("audit_logs").insert(uses.map((use) => ({ brand_id: brandId, actor_type: "system", action: CLIP_USED_ACTION, entity_type: "content_item", entity_id: contentId, details: { ...use, at } })));
  }
  const old = new Date(Date.now() - (CLIP_MAX_AGE_DAYS + 30) * 86_400_000).toISOString();
  await admin.from("audit_logs").delete().eq("brand_id", brandId).eq("action", CLIP_USED_ACTION).lt("created_at", old);
}

async function readRows(db: SupabaseClient, brandId: string): Promise<ClipRow[]> {
  const { data } = await db.from("audit_logs").select("entity_id, details, created_at").eq("brand_id", brandId).eq("action", CLIP_USED_ACTION).order("id", { ascending: false }).limit(4000);
  return ((data ?? []) as { entity_id: string; details: ClipUse | null; created_at: string }[]).filter((r) => r.details?.clipId).map((r) => ({ contentId: r.entity_id, at: r.created_at, use: r.details as ClipUse }));
}

export async function readBlockedClips(db: SupabaseClient, brandId: string): Promise<Map<string, { title: string; at: string }>> {
  const { data } = await db.from("audit_logs").select("details, created_at").eq("brand_id", brandId).eq("action", CLIP_BLOCK_ACTION).order("id", { ascending: true }).limit(2000);
  const out = new Map<string, { title: string; at: string }>();
  for (const r of (data ?? []) as { details: { clipId?: string; blocked?: boolean; title?: string } | null; created_at: string }[]) {
    if (!r.details?.clipId) continue;
    if (r.details.blocked === false) out.delete(r.details.clipId);
    else out.set(r.details.clipId, { title: r.details.title ?? "", at: r.created_at });
  }
  return out;
}

// The posts whose videos were kept: scheduled or published.
async function keptPosts(db: SupabaseClient, brandId: string, ids: string[]): Promise<{ kept: Set<string>; titles: Map<string, string> }> {
  const kept = new Set<string>();
  const titles = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const slice = ids.slice(i, i + 200);
    const [{ data: items }, { data: jobs }] = await Promise.all([
      db.from("content_items").select("id, title, status").eq("brand_id", brandId).in("id", slice),
      db.from("publish_jobs").select("content_id, status").in("content_id", slice).in("status", ["queued", "publishing", "published"]),
    ]);
    const live = new Set(((jobs ?? []) as { content_id: string }[]).map((j) => j.content_id));
    for (const it of (items ?? []) as { id: string; title: string; status: string }[]) {
      titles.set(it.id, it.title);
      if (it.status === "published" || (it.status === "approved" && live.has(it.id))) kept.add(it.id);
    }
  }
  return { kept, titles };
}

export async function readClipLibrary(db: SupabaseClient, brandId: string): Promise<{ clips: LibraryClip[]; blocked: Map<string, { title: string; at: string }>; pending: number }> {
  const [rows, blocked] = await Promise.all([readRows(db, brandId), readBlockedClips(db, brandId)]);
  const { kept, titles } = await keptPosts(db, brandId, [...new Set(rows.map((r) => r.contentId))]);
  const clips = libraryClips(rows, { kept, blocked: new Set(blocked.keys()), titles });
  const pending = new Set(rows.filter((r) => !kept.has(r.contentId)).map((r) => r.use.clipId)).size;
  return { clips, blocked, pending };
}

// What a video being made gets: the library to choose from, and the clips it
// must not use (blocked, or in the latest videos).
export async function clipsForRender(admin: SupabaseClient, brandId: string, contentId: string): Promise<{ library: LibraryClip[]; avoid: string[] }> {
  const [rows, blocked] = await Promise.all([readRows(admin, brandId), readBlockedClips(admin, brandId)]);
  const { kept } = await keptPosts(admin, brandId, [...new Set(rows.map((r) => r.contentId))]);
  const blockedIds = new Set(blocked.keys());
  return {
    library: libraryClips(rows, { kept, blocked: blockedIds }).slice(0, 400),
    avoid: clipsToAvoid(rows, { blocked: blockedIds, contentId }),
  };
}
