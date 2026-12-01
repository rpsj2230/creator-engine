import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BACKUP_ACTION } from "./app-url";
import { signInOrigin, type AppAddresses } from "./app-addresses";

// The main address (Settings → This app's web address) and the backup address.
export async function readAppAddresses(db: SupabaseClient): Promise<AppAddresses> {
  const [{ data: settings }, { data: backupRow }] = await Promise.all([
    db.from("app_settings").select("app_url").maybeSingle(),
    db.from("audit_logs").select("details").eq("action", BACKUP_ACTION).order("id", { ascending: false }).limit(1),
  ]);
  const backup = (backupRow?.[0] as { details?: { url?: unknown } } | undefined)?.details?.url;
  return { main: (settings?.app_url as string | null) ?? null, backup: typeof backup === "string" && backup ? backup : (process.env.APP_BASE_URL?.trim() || null) };
}

export async function saveBackupAddress(admin: SupabaseClient, url: string, userId: string): Promise<void> {
  const { data } = await admin.from("audit_logs").select("id").eq("action", BACKUP_ACTION).order("id", { ascending: false }).limit(1);
  const existing = data?.[0] as { id: number } | undefined;
  const details = { url, at: new Date().toISOString() };
  if (existing) await admin.from("audit_logs").update({ details, actor_id: userId }).eq("id", existing.id);
  else await admin.from("audit_logs").insert({ actor_id: userId, actor_type: "user", action: BACKUP_ACTION, entity_type: "app", details });
}

// The same sign-in start on one of the app's own addresses, when the page was
// opened elsewhere (see signInOrigin); null to go ahead here.
export async function signInMove(url: URL): Promise<string | null> {
  try {
    const { adminConfigured, createAdminClient } = await import("./supabase/admin");
    if (!adminConfigured()) return null;
    const to = signInOrigin(url.origin, await readAppAddresses(createAdminClient()));
    return to ? `${to}${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}
