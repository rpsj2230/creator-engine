import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CLOSED_ACTION, isClosedPost, latestMarks, type CloseMark, type MarkRow } from "./closed-core";

const CHUNK = 150;

// The latest close mark of each of these posts.
export async function readCloseMarks(db: SupabaseClient, ids: string[]): Promise<Map<string, CloseMark>> {
  const unique = [...new Set(ids)];
  const rows: MarkRow[] = [];
  const parts: string[][] = [];
  for (let i = 0; i < unique.length; i += CHUNK) parts.push(unique.slice(i, i + CHUNK));
  const results = await Promise.all(
    parts.map((part) => db.from("audit_logs").select("entity_id, details, created_at").eq("action", CLOSED_ACTION).in("entity_id", part).order("id", { ascending: false }).limit(5000)),
  );
  // Each post is in one part only, and each part is newest first.
  for (const r of results) rows.push(...((r.data ?? []) as MarkRow[]));
  return latestMarks(rows);
}

// Of these posts, the ones closed (rejected, and closed after review).
export async function closedAmong(db: SupabaseClient, posts: { id: string; status: string }[]): Promise<Set<string>> {
  const rejected = posts.filter((p) => p.status === "rejected");
  if (rejected.length === 0) return new Set();
  const marks = await readCloseMarks(db, rejected.map((p) => p.id));
  return new Set(rejected.filter((p) => isClosedPost(p.status, marks.get(p.id))).map((p) => p.id));
}

// The brand's rejected posts: how many wait for review, and which are closed.
export async function rejectedSummary(db: SupabaseClient, brandId: string): Promise<{ toReview: number; closed: Set<string> }> {
  const { data } = await db.from("content_items").select("id").eq("brand_id", brandId).eq("status", "rejected").limit(3000);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return { toReview: 0, closed: new Set() };
  const marks = await readCloseMarks(db, ids);
  const closed = new Set(ids.filter((id) => marks.get(id)?.closed === true));
  return { toReview: ids.length - closed.size, closed };
}

// Writes a mark for each post: closed, or open again (also on every rejection).
export async function writeCloseMarks(db: SupabaseClient, brandId: string, actorId: string | null, ids: string[], closed: boolean): Promise<string | null> {
  if (ids.length === 0) return null;
  const { error } = await db.from("audit_logs").insert(ids.map((id) => ({ brand_id: brandId, actor_id: actorId, actor_type: "user", action: CLOSED_ACTION, entity_type: "content_item", entity_id: id, details: { closed } })));
  return error ? error.message : null;
}
