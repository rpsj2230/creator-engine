import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CHANNELS, DEFAULT_CHANNELS_ACTION, parseAutoSchedule, parseInstagramStory, parseCarouselVideo, parseDefaultChannels } from "./default-channels";

// The brand's default channels: the latest saved choice, or YouTube,
// Instagram and Facebook.
async function latest(db: SupabaseClient, brandId: string): Promise<unknown> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", DEFAULT_CHANNELS_ACTION).order("id", { ascending: false }).limit(1);
  return (data?.[0] as { details?: unknown } | undefined)?.details ?? null;
}

export async function readDefaultChannels(db: SupabaseClient, brandId: string): Promise<string[]> {
  return parseDefaultChannels(await latest(db, brandId)) ?? DEFAULT_CHANNELS;
}

// Whether a carousel's video also goes out beside its slides (on by default).
export async function readCarouselVideo(db: SupabaseClient, brandId: string): Promise<boolean> {
  return parseCarouselVideo(await latest(db, brandId));
}

// Whether each Instagram post is also shared to the Story.
export async function readInstagramStory(db: SupabaseClient, brandId: string): Promise<boolean> {
  return parseInstagramStory(await latest(db, brandId));
}

// Whether approving a post also schedules it (on by default).
export async function readAutoSchedule(db: SupabaseClient, brandId: string): Promise<boolean> {
  return parseAutoSchedule(await latest(db, brandId));
}
