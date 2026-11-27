import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ALERT_KEYS, ALERT_TYPE, dueSoonTitle } from "./alerts";

// Raises one of the app's own alerts. The same alert (same label) is never
// repeated: while one is unread it is brought up to date in place; once read,
// a new one is raised only after `everyHours`. Returns whether a new alert
// (or a changed one) now waits for the owner.
export async function raiseAlert(
  admin: SupabaseClient,
  brandId: string,
  alert: { key: string; title: string; body?: string; link: string; severity?: "warning" | "critical"; everyHours?: number },
): Promise<boolean> {
  const since = new Date(Date.now() - (alert.everyHours ?? 24) * 3_600_000).toISOString();
  const { data } = await admin
    .from("notifications")
    .select("id, title, body, read_at, created_at")
    .eq("brand_id", brandId)
    .eq("type", ALERT_TYPE)
    .like("title", `${alert.key}%`)
    .order("created_at", { ascending: false })
    .limit(1);
  const last = (data?.[0] ?? null) as { id: string; title: string; body: string | null; read_at: string | null; created_at: string } | null;
  const body = alert.body?.slice(0, 900) ?? null;
  if (last && !last.read_at) {
    if (last.title === alert.title && (last.body ?? null) === body) return false;
    await admin.from("notifications").update({ title: alert.title, body, link: alert.link, severity: alert.severity ?? "warning", created_at: new Date().toISOString() }).eq("id", last.id);
    return true;
  }
  if (last && last.created_at > since) return false;
  await admin.from("notifications").insert({ brand_id: brandId, type: ALERT_TYPE, severity: alert.severity ?? "warning", title: alert.title, body, link: alert.link });
  return true;
}

// Marks the app's own alert as read when its cause is gone (nothing due, no
// failed video…), so the count only shows what still needs the owner.
export async function clearAlert(admin: SupabaseClient, brandId: string, key: string): Promise<void> {
  await admin.from("notifications").update({ read_at: new Date().toISOString() }).eq("brand_id", brandId).eq("type", ALERT_TYPE).like("title", `${key}%`).is("read_at", null);
}

const addDay = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// The app's own checks, every pass of the worker (every 15 minutes): posts due
// soon and not approved, and, at most every 6 hours, the owner's missing
// details, videos that failed, the storage limit and the backup.
export async function sweepAlerts(admin: SupabaseClient, deadline: number): Promise<number> {
  const { data: brands } = await admin.from("brands").select("id, created_by, timezone");
  const { dateInZone } = await import("./content/posting-schedule");
  let raised = 0;
  for (const brand of (brands ?? []) as { id: string; created_by: string; timezone: string | null }[]) {
    if (Date.now() > deadline) break;
    let zone = "Asia/Singapore";
    try {
      zone = brand.timezone && Intl.DateTimeFormat("en", { timeZone: brand.timezone }) ? brand.timezone : zone;
    } catch {
      // An unknown zone: Singapore.
    }
    const today = dateInZone(new Date(), zone);
    const tomorrow = addDay(today, 1);
    // 1. Due today or tomorrow, not approved yet.
    const { data: due } = await admin
      .from("content_items")
      .select("proposed_date")
      .eq("brand_id", brand.id)
      .in("proposed_date", [today, tomorrow])
      .in("status", ["draft", "in_review", "ready_for_approval", "needs_revision"])
      .limit(200);
    const dueRows = (due ?? []) as { proposed_date: string }[];
    const dueToday = dueRows.filter((r) => r.proposed_date === today).length;
    const dueTomorrow = dueRows.length - dueToday;
    if (dueRows.length > 0) {
      if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.dueSoon, title: dueSoonTitle(dueToday, dueTomorrow), body: "Approve their scripts (or get them from ChatGPT) so their videos are ready in time. Otherwise the reserve shelf fills the posting time.", link: "/needs-me", everyHours: 12 })) raised += 1;
    } else await clearAlert(admin, brand.id, ALERT_KEYS.dueSoon);

    // 2. The slower checks, at most every 6 hours per brand.
    const { data: lastSweep } = await admin.from("audit_logs").select("created_at").eq("brand_id", brand.id).eq("action", ALERT_SWEEP_ACTION).order("id", { ascending: false }).limit(1);
    const lastAt = (lastSweep?.[0] as { created_at?: string } | undefined)?.created_at;
    if (lastAt && Date.now() - new Date(lastAt).getTime() < 6 * 3_600_000) continue;
    await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: ALERT_SWEEP_ACTION, entity_type: "brand", entity_id: brand.id, details: {} });
    try {
      const { readNeedsMe } = await import("./needs-me");
      const needs = await readNeedsMe(admin, { id: brand.id, role: "owner", timezone: zone });
      if (needs.facts.length > 0) {
        if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.details, title: `${ALERT_KEYS.details} ${needs.facts.length} question${needs.facts.length === 1 ? "" : "s"} for your posts`, body: "Some posts need a detail only you know. Answer in Needs me, or let them be written without it.", link: "/needs-me#facts", everyHours: 24 })) raised += 1;
      } else await clearAlert(admin, brand.id, ALERT_KEYS.details);
      if (needs.buildFailed.length > 0) {
        if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.videosFailed, title: `${ALERT_KEYS.videosFailed} ${needs.buildFailed.length} approved post${needs.buildFailed.length === 1 ? "" : "s"}`, body: needs.buildFailed.slice(0, 3).map((p) => `${p.title}: ${p.reason}`).join(" | "), link: "/needs-me#build-failed", everyHours: 24 })) raised += 1;
      } else await clearAlert(admin, brand.id, ALERT_KEYS.videosFailed);
    } catch (error) {
      console.error(`alerts (needs me) ${brand.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
    const { STORAGE_CAP_NOTE } = await import("./media/pictures");
    const { count: capWait } = await admin.from("content_items").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("render_status", "voiced").like("render_error", `${STORAGE_CAP_NOTE.slice(0, 40)}%`);
    const { STORAGE_WAIT_NOTE } = await import("./social/publish");
    const { count: postWait } = await admin.from("publish_jobs").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("status", "queued").like("error", `${STORAGE_WAIT_NOTE.slice(0, 40)}%`);
    if ((capWait ?? 0) > 0 || (postWait ?? 0) > 0) {
      const parts = [(capWait ?? 0) > 0 ? `${capWait} video${capWait === 1 ? "" : "s"} waiting to be made` : "", (postWait ?? 0) > 0 ? `${postWait} channel post${postWait === 1 ? "" : "s"} waiting to go out` : ""].filter(Boolean).join(", ");
      if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.storage, title: `${ALERT_KEYS.storage} ${parts}`, body: "Backblaze's free daily download allowance (1 GB) is used up. Everything continues by itself when it renews at midnight UTC (5:30 am in India). To avoid it: add a card in Backblaze and raise the daily download cap (downloads up to three times what you store each month are free), or connect Cloudflare R2, which has no download limit.", link: "/storage", everyHours: 12 })) raised += 1;
    } else await clearAlert(admin, brand.id, ALERT_KEYS.storage);
    // The storage itself filling up: past 80%, new videos soon cannot be saved.
    try {
      const { loadTargets, usageByTarget } = await import("./storage");
      const { isArchiveProvider } = await import("./storage/terabox-core");
      const targets = (await loadTargets(admin, brand.id)).filter((t) => t.enabled && !isArchiveProvider(t.provider));
      const capacity = targets.reduce((sum, t) => sum + Number(t.capacity_bytes ?? 0), 0);
      if (capacity > 0) {
        const used = await usageByTarget(admin, brand.id);
        const total = targets.reduce((sum, t) => sum + (used.get(t.id) ?? 0), 0);
        const { mbText } = await import("./storage/cleanup-core");
        if (total / capacity >= 0.8) {
          if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.storageFull, title: `${ALERT_KEYS.storageFull} ${mbText(total)} of ${mbText(capacity)} used`, body: "When it is full, new videos cannot be saved. Free up space on the Storage page: earlier builds no post uses and rejected posts' videos can go.", link: "/storage#free-up", everyHours: 24 })) raised += 1;
        } else await clearAlert(admin, brand.id, ALERT_KEYS.storageFull);
      }
    } catch (error) {
      console.error(`alerts (storage) ${brand.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
    // GitHub minutes: on a private repository, video making stops when the month's allowance runs out.
    try {
      const { githubMinutes } = await import("./github-minutes");
      const m = await githubMinutes(admin);
      if (m.reported && m.level !== "ok") {
        if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.githubMinutes, title: `${ALERT_KEYS.githubMinutes} ${m.used} of ${m.budget} used this month`, body: `About ${m.projected} by the month's end at this pace. On a private repository, video making stops when the minutes run out. Re-make fewer videos this month, or raise the budget if your GitHub plan allows more.`, link: "/system-check", everyHours: 24 })) raised += 1;
      } else await clearAlert(admin, brand.id, ALERT_KEYS.githubMinutes);
    } catch (error) {
      console.error(`alerts (minutes) ${brand.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
    const { lastBackup } = await import("./system-check");
    const backup = await lastBackup().catch(() => ({ at: null, known: false }));
    // Only a backup that used to run and stopped: never set up is a to-do, not an alert.
    if (backup.at && Date.now() - new Date(backup.at).getTime() > 48 * 3_600_000) {
      const days = Math.floor((Date.now() - new Date(backup.at).getTime()) / 86_400_000);
      if (await raiseAlert(admin, brand.id, { key: ALERT_KEYS.backup, title: `${ALERT_KEYS.backup} the last one was ${days} days ago`, body: "The nightly database backup has not run. Open GitHub → Actions → database-backup to see why.", link: "/todo#backup", everyHours: 24 })) raised += 1;
    } else if (backup.at) await clearAlert(admin, brand.id, ALERT_KEYS.backup);
  }
  return raised;
}

export const ALERT_SWEEP_ACTION = "alerts.sweep";
