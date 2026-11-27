import type { SupabaseClient } from "@supabase/supabase-js";
import { buildPlaybook, DEFAULT_PLAYBOOK, type Playbook, type PlaybookRow } from "./playbook";

// A brand's playbook rows. Before migration 0024 the table does not exist, the
// query errors, and the brand simply has no changes — the built-ins are used.
export async function loadPlaybookRows(client: SupabaseClient, brandId: string): Promise<PlaybookRow[]> {
  const { data, error } = await client.from("playbook_items").select("kind, key, data, enabled, created_at").eq("brand_id", brandId).limit(1000);
  if (error || !data) return [];
  return data as PlaybookRow[];
}

// The playbook the writer and the stand-in picker use for a brand.
export async function loadPlaybook(client: SupabaseClient, brandId: string): Promise<Playbook> {
  const rows = await loadPlaybookRows(client, brandId);
  return rows.length === 0 ? DEFAULT_PLAYBOOK : buildPlaybook(rows);
}
