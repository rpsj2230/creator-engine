import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { credentialsFor, loadTargets, usageByTarget } from "./index";
import { presignUpload } from "./s3";
import { isS3Provider } from "./terabox-core";

// Moves files kept in Supabase Storage (from before an S3-compatible target
// such as Backblaze B2 was connected) to that target, one at a time:
// copied, the media record pointed at the new place, and only then removed
// from Supabase. A file that fails at any step stays where it was, still
// working. Every link in the app goes through the media record, so nothing
// that uses a moved file changes.
export type MoveResult = { target: string | null; moved: { id: string; title: string; bytes: number }[]; failed: { id: string; title: string; error: string }[]; left: number };

export async function moveSupabaseFilesToTarget(admin: SupabaseClient, brandId: string, opts: { limit?: number; deadlineMs?: number; go?: boolean } = {}): Promise<MoveResult> {
  const deadline = Date.now() + (opts.deadlineMs ?? 240_000);
  const { data, count } = await admin
    .from("media_assets")
    .select("id, title, storage_path, mime_type, size_bytes", { count: "exact" })
    .eq("brand_id", brandId)
    .is("storage_target_id", null)
    .not("storage_path", "is", null)
    .order("created_at", { ascending: true })
    .limit(opts.limit ?? 100);
  const rows = (data ?? []) as { id: string; title: string; storage_path: string; mime_type: string | null; size_bytes: number | null }[];
  const total = count ?? rows.length;

  const targets = await loadTargets(admin, brandId);
  const used = await usageByTarget(admin, brandId);
  const needed = rows.reduce((sum, r) => sum + Number(r.size_bytes ?? 0), 0);
  const target = targets.find((t) => t.enabled && isS3Provider(t.provider) && Number(t.capacity_bytes) - (used.get(t.id) ?? 0) > needed);
  const result: MoveResult = { target: target ? `${target.provider}: ${target.name}` : null, moved: [], failed: [], left: total };
  if (!target || !opts.go) return result;
  const creds = await credentialsFor(target);

  for (const r of rows) {
    if (Date.now() > deadline) break;
    try {
      const { data: blob, error: readError } = await admin.storage.from("media").download(r.storage_path);
      if (readError || !blob) throw new Error(`read: ${readError?.message ?? "no file"}`);
      const bytes = await blob.arrayBuffer();
      const mime = r.mime_type ?? (blob.type || "application/octet-stream");
      const put = await fetch(await presignUpload(creds, r.storage_path, mime), { method: "PUT", headers: { "Content-Type": mime }, body: bytes });
      if (!put.ok) throw new Error(`copy: HTTP ${put.status} ${(await put.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)}`);
      // The record now points at the copy; the original is removed after.
      const { data: updated, error: updateError } = await admin.from("media_assets").update({ storage_target_id: target.id, size_bytes: bytes.byteLength }).eq("id", r.id).is("storage_target_id", null).select("id").maybeSingle();
      if (updateError || !updated) throw new Error(`record: ${updateError?.message ?? "changed meanwhile"}`);
      const { error: removeError } = await admin.storage.from("media").remove([r.storage_path]);
      if (removeError) console.error(`move ${r.id}: copied, but the Supabase original stays: ${removeError.message}`);
      result.moved.push({ id: r.id, title: r.title, bytes: bytes.byteLength });
      result.left -= 1;
    } catch (error) {
      result.failed.push({ id: r.id, title: r.title, error: error instanceof Error ? error.message : "failed" });
    }
  }
  return result;
}
