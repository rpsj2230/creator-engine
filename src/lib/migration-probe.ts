import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsValue, MIGRATION_PROBES, NO_BRAND, type MigrationProbe } from "./system-check-core";

// Whether one database update has been applied. A new table or column is
// looked for directly. An update that only widens what a column accepts is
// tested by saving a row for a brand that does not exist: the database
// refuses it either way, and stores nothing, but it names a value the column
// does not accept (23514) before it notices the missing brand (23503).
export async function migrationPresent(admin: SupabaseClient, probe: MigrationProbe): Promise<boolean> {
  if (probe.accepts) {
    const { data, error } = await admin.from(probe.table).insert({ brand_id: NO_BRAND, [probe.accepts.column]: probe.accepts.value }).select("id");
    // Should a row ever be saved (it cannot be, with no such brand), it is removed at once.
    const saved = (data ?? []) as { id: string }[];
    if (saved.length > 0) await admin.from(probe.table).delete().in("id", saved.map((row) => row.id));
    return acceptsValue(error?.code);
  }
  const { error } = probe.column
    ? await admin.from(probe.table).select(probe.column).limit(1)
    : await admin.from(probe.table).select("*", { head: true, count: "exact" }).limit(1);
  return !error;
}

// Whether the database accepts LinkedIn connections (migration 0029).
export async function linkedinAccepted(admin: SupabaseClient): Promise<boolean> {
  const probe = MIGRATION_PROBES.find((p) => p.file === "0029_linkedin.sql");
  return probe ? migrationPresent(admin, probe) : true;
}
