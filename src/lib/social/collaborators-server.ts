import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COLLABORATORS_ACTION, parseCollaborators, type Collaborator } from "./collaborators";

// The brand's collaborators as last saved in Settings.
export async function readCollaborators(db: SupabaseClient, brandId: string): Promise<Collaborator[]> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COLLABORATORS_ACTION).order("id", { ascending: false }).limit(1);
  return parseCollaborators((data?.[0] as { details?: unknown } | undefined)?.details ?? null);
}
