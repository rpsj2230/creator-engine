import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FootageBrief } from "./footage-narration";
import { FOOTAGE_ROLE, queueFootage, saveFootageBrief } from "./footage-queue";

export type FootagePost = { ok: true; contentId: string } | { ok: false; error: string };

// Creates the post that a piece of footage will be edited into, attaches the
// footage to it and hands it to the worker. Used by the Media library button
// and by the start-to-end test.
export async function createFootagePost(admin: SupabaseClient, opts: { brandId: string; userId: string; language: string | null; asset: { id: string; title: string }; brief?: FootageBrief }): Promise<FootagePost> {
  const title = `A short from your footage: ${opts.asset.title.replace(/\.[a-z0-9]{2,5}$/i, "")}`.slice(0, 190);
  const { data: item, error } = await admin
    .from("content_items")
    .insert(await (await import("@/lib/content/pillar-fill")).withPillar(admin, { brand_id: opts.brandId, pillar_id: null as string | null, title, format: "short_video", language: /^hi/i.test(opts.language ?? "") ? "Hindi" : "English", status: "draft", created_by: opts.userId }))
    .select("id")
    .single();
  if (error || !item) return { ok: false, error: error?.message ?? "Could not create the post." };
  const contentId = item.id as string;
  const { error: linkError } = await admin.from("content_assets").insert({ content_id: contentId, asset_id: opts.asset.id, sort_order: 0, role: FOOTAGE_ROLE });
  if (linkError) {
    await admin.from("content_items").delete().eq("id", contentId);
    return { ok: false, error: linkError.message };
  }
  // How it is to be edited, and what the owner said about it.
  if (opts.brief && (opts.brief.mode !== "auto" || opts.brief.context)) await saveFootageBrief(admin, { brandId: opts.brandId, userId: opts.userId, contentId, brief: opts.brief });
  await queueFootage(admin, contentId);
  return { ok: true, contentId };
}
