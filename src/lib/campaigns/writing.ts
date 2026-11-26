import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// How a campaign's posts are planned and written: by the app's AI
// ("app"), or by the owner in a free chat app ("chat": the campaign page
// gives the planning request to copy, and its posts wait in Writing batches).
// Kept in the activity log, the latest choice per campaign.
export const CAMPAIGN_WRITING_ACTION = "campaign.writing";
export type CampaignWriting = "app" | "chat";

export async function readCampaignWriting(db: SupabaseClient, brandId: string): Promise<Map<string, CampaignWriting>> {
  const { data } = await db.from("audit_logs").select("entity_id, details").eq("brand_id", brandId).eq("action", CAMPAIGN_WRITING_ACTION).order("id", { ascending: false }).limit(500);
  const out = new Map<string, CampaignWriting>();
  for (const r of (data ?? []) as { entity_id: string; details: { mode?: unknown } | null }[]) if (!out.has(r.entity_id)) out.set(r.entity_id, r.details?.mode === "chat" ? "chat" : "app");
  return out;
}

export async function saveCampaignWriting(db: SupabaseClient, brandId: string, userId: string, campaignId: string, mode: CampaignWriting): Promise<void> {
  await db.from("audit_logs").insert({ brand_id: brandId, actor_id: userId, action: CAMPAIGN_WRITING_ACTION, entity_type: "campaign", entity_id: campaignId, details: { mode } });
}
