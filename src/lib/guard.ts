import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// True once a table exists. Lets new pages degrade to a friendly notice
// before their migration has been applied, instead of crashing.
export async function tableReady(supabase: SupabaseClient, table: string): Promise<boolean> {
  // Select "*" so this works for tables whose key is not named "id".
  const { error } = await supabase.from(table).select("*", { head: true, count: "exact" }).limit(1);
  return !error;
}

// True once a column exists. Lets a list include a newer column only after its
// migration has been applied, instead of the whole query failing.
export async function columnReady(supabase: SupabaseClient, table: string, column: string): Promise<boolean> {
  const { error } = await supabase.from(table).select(column).limit(1);
  return !error;
}
