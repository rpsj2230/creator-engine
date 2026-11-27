import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// After a fact's words change, its meaning fingerprint is made again. Best
// effort: before the database step for meaning search the column is missing.
export async function clearFingerprint(db: SupabaseClient, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.from("personal_knowledge").update({ embedded_at: null }).in("id", ids);
}
