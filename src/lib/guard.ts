import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// True once a table exists. Lets new pages degrade to a friendly notice
// before their migration has been applied, instead of crashing.
export async function tableReady(supabase: SupabaseClient, table: string): Promise<boolean> {
  // Select "*" so this works for tables whose key is not named "id".
  const { error } = await supabase.from(table).select("*", { head: true, count: "exact" }).limit(1);
  return !error;
}
