import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Whether a table or column exists, so pages degrade to a friendly notice
// before a migration has been applied instead of crashing. A database update
// is never taken back, so once something is found it is remembered for the
// life of the server and never asked again: these checks used to cost a
// database round trip (and, for tables, a count of every row) on every page.
const known = new Set<string>();

// True once a table exists.
export async function tableReady(supabase: SupabaseClient, table: string): Promise<boolean> {
  const key = table;
  if (known.has(key)) return true;
  // Select "*" so this works for tables whose key is not named "id". No row
  // count is asked for: one row is enough to know the table answers.
  const { error } = await supabase.from(table).select("*", { head: true }).limit(1);
  if (!error) known.add(key);
  return !error;
}

// True once a column exists.
export async function columnReady(supabase: SupabaseClient, table: string, column: string): Promise<boolean> {
  const key = `${table}.${column}`;
  if (known.has(key)) return true;
  const { error } = await supabase.from(table).select(column, { head: true }).limit(1);
  if (!error) known.add(key);
  return !error;
}
