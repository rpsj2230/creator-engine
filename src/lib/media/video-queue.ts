import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isWaitingForPictures, videoClaimable } from "./pictures";
import { waitsForSlides } from "./video-queue-core";
import { lipsyncBusy } from "./presenter-lipsync";

// Posts whose voiceover is ready and whose video is still to be built. A post
// that waits for the free picture allowance is left out until it has renewed,
// and one whose presenter lip-sync is still being made until it is done.
export type VideoWork = {
  id: string;
  brand_id: string;
  pillar_id: string | null;
  title: string;
  hook: string | null;
  script: string | null;
  voiceover_asset_id: string | null;
  scene_plan: unknown;
  render_error: string | null;
  updated_at: string;
  format?: string | null;
  slide_asset_ids?: string[] | null;
  slides_status?: string | null;
  language?: string | null;
  campaign_id?: string | null;
};

export async function waitingVideos(admin: SupabaseClient, limit = 5, now = new Date()): Promise<VideoWork[]> {
  const { data } = await admin
    .from("content_items")
    .select("id, brand_id, pillar_id, title, hook, script, voiceover_asset_id, scene_plan, render_error, updated_at, format, slide_asset_ids, slides_status, language, campaign_id")
    .eq("render_status", "voiced")
    .not("voiceover_asset_id", "is", null)
    .order("updated_at", { ascending: true })
    .limit(60);
  const open = ((data ?? []) as VideoWork[]).filter((row) => videoClaimable(row.render_error, row.updated_at, now) && !waitsForSlides(row));
  const busy = await lipsyncBusy(admin, open.map((row) => row.id));
  return open.filter((row) => !busy.has(row.id)).slice(0, limit);
}

// How many posts are waiting for the picture allowance to renew.
export async function videosWaitingForPictures(admin: SupabaseClient, brandId?: string): Promise<{ id: string; title: string; updated_at: string }[]> {
  let query = admin.from("content_items").select("id, title, render_error, updated_at").eq("render_status", "voiced").not("render_error", "is", null).order("updated_at", { ascending: true }).limit(60);
  if (brandId) query = query.eq("brand_id", brandId);
  const { data } = await query;
  return ((data ?? []) as { id: string; title: string; render_error: string | null; updated_at: string }[]).filter((row) => isWaitingForPictures(row.render_error)).map(({ id, title, updated_at }) => ({ id, title, updated_at }));
}
