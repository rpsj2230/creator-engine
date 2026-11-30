import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addedTodos, applySkips, ownerTodos, skippedTodos, TODO_SKIP_ACTION, WORKER_CAPABILITIES_ACTION, type OwnerTodo, markedDoneTodos } from "./owner-todos-core";
import { STORAGE_CAP_NOTE } from "./media/pictures";

// The owner's to-do list, read from what the app can see: the video worker's
// own report (which keys it has, whether today's AI pictures ran out), the
// app's settings, and GitHub (when the last backup was saved; asked at most
// every 30 minutes, so pages stay fast).

let backupMemo: { checkedAt: number; value: { at: string | null; known: boolean } } | null = null;

async function backupState(): Promise<{ at: string | null; known: boolean }> {
  if (backupMemo && Date.now() - backupMemo.checkedAt < 30 * 60_000) return backupMemo.value;
  const { lastBackup } = await import("./system-check");
  const value = await lastBackup().catch(() => ({ at: null, known: false }));
  backupMemo = { checkedAt: Date.now(), value };
  return value;
}

// Whether long videos can be saved yet (checked with the server role, at most every half hour).
async function longReady(brandId: string): Promise<boolean | undefined> {
  try {
    const { adminConfigured, createAdminClient } = await import("./supabase/admin");
    if (!adminConfigured()) return undefined;
    const admin = createAdminClient();
    const { data: brand } = await admin.from("brands").select("id, created_by").eq("id", brandId).maybeSingle();
    if (!brand) return undefined;
    const { longVideosReady } = await import("./content/long-videos");
    return await longVideosReady(admin, brand as { id: string; created_by: string });
  } catch {
    return undefined;
  }
}

export const readOwnerTodos = cache(async (db: SupabaseClient, brandId: string): Promise<OwnerTodo[]> => {
  const [{ data }, backup, capWait, skips] = await Promise.all([
    db.from("audit_logs").select("details, created_at").eq("brand_id", brandId).eq("action", WORKER_CAPABILITIES_ACTION).order("id", { ascending: false }).limit(20),
    backupState(),
    db.from("content_items").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("render_status", "voiced").like("render_error", `${STORAGE_CAP_NOTE.slice(0, 40)}%`),
    db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", TODO_SKIP_ACTION).order("id", { ascending: false }).limit(200),
  ]);
  const rows = (data ?? []) as { details: { stockVideoKey?: boolean; aiPictures?: boolean; aiPicturesUsedUp?: boolean } | null; created_at: string }[];
  const latest = rows[0]?.details ?? null;
  const dayAgo = Date.now() - 24 * 3_600_000;
  const { azureConfigured } = await import("./media/azure-tts");
  const todos = ownerTodos({
    stockVideoKey: Boolean(process.env.PIXABAY_API_KEY || process.env.PEXELS_API_KEY || process.env.COVERR_API_KEY) || (latest ? latest.stockVideoKey === true : null),
    coverrKey: Boolean(process.env.COVERR_API_KEY),
    aiPictures: latest ? latest.aiPictures === true : null,
    aiPicturesUsedUp: rows.some((r) => r.details?.aiPicturesUsedUp === true && new Date(r.created_at).getTime() > dayAgo),
    backup,
    onlineVoice: azureConfigured(),
    storageCapWaiting: capWait.count ?? 0,
    longVideosReady: await longReady(brandId),
    results: await import("./social/results").then((m) => m.readResultsStatus(db, brandId)).catch(() => ({})),
    instagramLogin: await import("./social/oauth").then((m) => (m.instagramConfigured() ? ("instagram" as const) : ("meta" as const))),
  });
  const choiceRows = (skips.data ?? []) as { details: { id?: unknown; skip?: unknown; add?: unknown } | null }[];
  return applySkips(todos, skippedTodos(choiceRows), addedTodos(choiceRows), markedDoneTodos(choiceRows));
});
