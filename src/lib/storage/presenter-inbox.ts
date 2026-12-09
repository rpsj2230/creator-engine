import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { credentialsFor, loadTargets, usageByTarget } from "./index";
import { pickTarget } from "./pool";
import { isInboxFolderName, PRESENTER_INBOX, presenterInboxPlan, type InboxFile, type InboxRecord } from "./presenter-inbox-core";
import { presignUpload } from "./s3";
import { isS3Provider } from "./terabox-core";

// Empties the presenter's drop folder in Supabase Storage into the brand's
// usual storage (see presenter-inbox-core.ts). Without such storage
// connected, the files stay in Supabase Storage and keep working from there.
export type InboxResult = { moved: number; removed: number; waiting: number; failed: string[] };

export async function presenterInboxSweep(admin: SupabaseClient, deadline: number): Promise<InboxResult> {
  const result: InboxResult = { moved: 0, removed: 0, waiting: 0, failed: [] };
  const { data: brands } = await admin.from("brands").select("id");
  for (const { id: brandId } of (brands ?? []) as { id: string }[]) {
    if (Date.now() > deadline) break;
    const tag = brandId.slice(0, 8);
    // The brand's "presenter" folder, as "presenter" or "Presenter" (the
    // search may or may not ignore case). Folders are listed without an id.
    const dirs = new Set<string>();
    let listFailed = false;
    for (const search of [PRESENTER_INBOX, "Presenter"]) {
      const { data: top, error: topError } = await admin.storage.from("media").list(brandId, { limit: 100, search });
      if (topError) listFailed = true;
      for (const o of top ?? []) if (!o.id && isInboxFolderName(o.name)) dirs.add(o.name);
    }
    if (listFailed && dirs.size === 0) {
      result.failed.push(`${tag}: list: the brand's folder could not be read`);
      continue;
    }
    const files: InboxFile[] = [];
    for (const name of dirs) {
      const folder = `${brandId}/${name}`;
      const { data: listed, error: listError } = await admin.storage.from("media").list(folder, { limit: 200 });
      if (listError) {
        result.failed.push(`${tag}: list: ${listError.message}`);
        continue;
      }
      for (const o of listed ?? []) {
        if (o.id) files.push({ path: `${folder}/${o.name}`, size: Number((o.metadata as { size?: number } | null)?.size) || null });
      }
    }
    if (files.length === 0) continue;
    const { data: rows, error: rowsError } = await admin
      .from("media_assets")
      .select("id, storage_path, storage_target_id, size_bytes, mime_type")
      .eq("brand_id", brandId)
      .in("storage_path", files.map((f) => f.path));
    if (rowsError) {
      result.failed.push(`${tag}: records: ${rowsError.message}`);
      continue;
    }
    const records: InboxRecord[] = ((rows ?? []) as { id: string; storage_path: string; storage_target_id: string | null; size_bytes: number | null; mime_type: string | null }[]).map((r) => ({
      id: r.id,
      path: r.storage_path,
      targetId: r.storage_target_id,
      size: r.size_bytes === null ? null : Number(r.size_bytes),
      mime: r.mime_type,
    }));
    const plan = presenterInboxPlan(files, records);
    result.waiting += plan.unregistered.length + plan.tooLarge.length;

    // Originals moved on an earlier run: their links have all expired.
    if (plan.remove.length > 0) {
      const { error } = await admin.storage.from("media").remove(plan.remove);
      if (error) result.failed.push(`${tag}: remove: ${error.message}`);
      else result.removed += plan.remove.length;
    }
    if (plan.move.length === 0) continue;

    const targets = (await loadTargets(admin, brandId)).filter((t) => t.enabled && isS3Provider(t.provider));
    if (targets.length === 0) {
      result.waiting += plan.move.length;
      continue;
    }
    const used = await usageByTarget(admin, brandId);
    for (const r of plan.move) {
      if (Date.now() > deadline) break;
      const asset = r.id.slice(0, 8);
      try {
        const pool = targets.map((t) => ({ id: t.id, name: t.name, capacityBytes: Number(t.capacity_bytes), usedBytes: used.get(t.id) ?? 0, enabled: t.enabled, priority: t.priority }));
        const chosen = pickTarget(pool, r.size ?? 0);
        const target = chosen ? targets.find((t) => t.id === chosen.id) : undefined;
        if (!target) {
          result.waiting += 1;
          continue;
        }
        const { data: blob, error: readError } = await admin.storage.from("media").download(r.path);
        if (readError || !blob) throw new Error(`read: ${readError?.message ?? "no file"}`);
        const bytes = await blob.arrayBuffer();
        const mime = r.mime ?? (blob.type || "application/octet-stream");
        const put = await fetch(await presignUpload(await credentialsFor(target), r.path, mime), { method: "PUT", headers: { "Content-Type": mime }, body: bytes });
        if (!put.ok) throw new Error(`copy: HTTP ${put.status}`);
        // Only a record still pointing at Supabase Storage is changed. The
        // original stays until a later run (see presenter-inbox-core.ts).
        const { data: updated, error: updateError } = await admin
          .from("media_assets")
          .update({ storage_target_id: target.id, size_bytes: bytes.byteLength })
          .eq("id", r.id)
          .is("storage_target_id", null)
          .select("id")
          .maybeSingle();
        if (updateError || !updated) throw new Error(`record: ${updateError?.message ?? "changed meanwhile"}`);
        used.set(target.id, (used.get(target.id) ?? 0) + bytes.byteLength);
        result.moved += 1;
      } catch (error) {
        result.failed.push(`${tag}/${asset}: ${error instanceof Error ? error.message : "failed"}`);
      }
    }
  }
  return result;
}
