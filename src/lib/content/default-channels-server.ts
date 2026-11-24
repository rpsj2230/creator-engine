import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CHANNELS, DEFAULT_CHANNELS_ACTION, parseDefaultChannels } from "./default-channels";

// The brand's default channels: the latest saved choice, or YouTube,
// Instagram and Facebook.
export async function readDefaultChannels(db: SupabaseClient, brandId: string): Promise<string[]> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", DEFAULT_CHANNELS_ACTION).order("id", { ascending: false }).limit(1);
  return parseDefaultChannels((data?.[0] as { details?: unknown } | undefined)?.details) ?? DEFAULT_CHANNELS;
}
