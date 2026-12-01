import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { credentialsFor, loadTargets, registerGeneratedAsset, removeStored, type TargetRow } from "@/lib/storage";
import { deleteObject, headObject } from "./s3";
import { chooseCopy, copiesIdentical, MIRROR_TAG, mirrorOf, mirrorPost, type CopyChoice, type Fingerprint } from "./mirror-core";
import { budgetForProvider } from "./read-budget-core";

// The second copy of a finished video in the other Backblaze account (see
// mirror-core.ts): checked against the original when it arrives, read when
// its account has more free downloads left, deleted once the post is out.

export type StoredRef = { storage_path?: string; storage_target_id?: string | null; size?: number; etag?: string };

async function check(targets: TargetRow[], ref: { storage_path: string; storage_target_id: string | null }) {
  const target = targets.find((t) => t.id === ref.storage_target_id);
  if (!target) return null;
  return headObject(await credentialsFor(target), ref.storage_path);
}

// Registers the second copy of a video (or teaser) once both stored copies
// are proven identical to the file the video maker made. A copy that differs
// is deleted and never used. Earlier second copies of the same post go.
export async function recordMirror(
  admin: SupabaseClient,
  brandId: string,
  contentId: string,
  main: { assetId: string; storage_path: string; storage_target_id: string | null },
  mirror: StoredRef | null | undefined,
  file: Fingerprint | null | undefined,
  label: string,
): Promise<{ ok: boolean; reason?: string }> {
  if (!mirror?.storage_path || !mirror.storage_target_id || !file || !(file.size > 0) || !/^[0-9a-f]{32}$/i.test(file.md5)) return { ok: false, reason: "no second copy was made" };
  const targets = await loadTargets(admin, brandId);
  // The fingerprints the storage gave both uploads (no extra request, so it
  // works even on a day the account's downloads are used up); else they are
  // read from the storage.
  const clean = (e: string | undefined) => (e ?? "").replace(/"/g, "").toLowerCase();
  const reported = clean(file.etag) && clean(mirror.etag);
  const [a, b] = reported
    ? [{ size: file.size, etag: clean(file.etag) }, { size: Number(mirror.size ?? 0), etag: clean(mirror.etag) }]
    : await Promise.all([check(targets, main), check(targets, { storage_path: mirror.storage_path, storage_target_id: mirror.storage_target_id })]);
  if (!copiesIdentical(a, b, file)) {
    const target = targets.find((t) => t.id === mirror.storage_target_id);
    if (target) await deleteObject(await credentialsFor(target), mirror.storage_path).catch(() => undefined);
    const reason = `the second copy did not match the original (sizes ${a?.size ?? "?"} / ${b?.size ?? "?"} of ${file.size} bytes)`;
    await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: "storage.mirror_refused", entity_type: "content_item", entity_id: contentId, details: { reason, label } });
    return { ok: false, reason };
  }
  const id = await registerGeneratedAsset(admin, brandId, {
    storage_path: mirror.storage_path,
    storage_target_id: mirror.storage_target_id,
    external_id: null,
    name: `mirror-${label}-${contentId}.mp4`,
    mime: "video/mp4",
    size: file.size,
    uploadedBy: null,
  });
  await admin
    .from("media_assets")
    .update({
      tags: [MIRROR_TAG, mirrorOf(main.assetId), mirrorPost(contentId), `mirror-kind:${label}`],
      description: `Identical second copy (${file.size} bytes, MD5 ${file.md5}${file.sha256 ? `, SHA-256 ${file.sha256}` : ""}) in another storage account, used when the first account's free downloads run out.`,
    })
    .eq("id", id);
  // The second copy of an earlier build of this post's video (or teaser) goes.
  const { data: older } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").eq("brand_id", brandId).contains("tags", [mirrorPost(contentId), `mirror-kind:${label}`]).neq("id", id);
  await dropAssets(admin, brandId, (older ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[]);
  return { ok: true };
}

async function dropAssets(admin: SupabaseClient, brandId: string, assets: { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[]): Promise<void> {
  for (const asset of assets) {
    try {
      await removeStored(admin, brandId, asset);
    } catch {
      // A file that cannot be removed is left; the record still goes.
    }
  }
  if (assets.length > 0) await admin.from("media_assets").delete().in("id", assets.map((a) => a.id));
}

// The copies of a file in the order to try them for a post going out: the
// one whose storage has the most free downloads left today first.
export async function copiesByAllowance(admin: SupabaseClient, assetId: string): Promise<string[]> {
  const first = await pickCopy(admin, assetId);
  const all = await copiesOf(admin, assetId);
  return [first, ...all.filter((id) => id !== first)];
}

// The copy of a file to read for a post going out: the original or its second
// copy, whichever storage has more free downloads left today.
export async function pickCopy(admin: SupabaseClient, assetId: string): Promise<string> {
  try {
    const { data: copies } = await admin.from("media_assets").select("id, storage_target_id").contains("tags", [mirrorOf(assetId)]);
    if (!copies || copies.length === 0) return assetId;
    const { data: original } = await admin.from("media_assets").select("brand_id, storage_target_id").eq("id", assetId).maybeSingle();
    if (!original) return assetId;
    const brandId = (original as { brand_id: string }).brand_id;
    const targets = await loadTargets(admin, brandId);
    const { readsToday } = await import("./read-budget");
    const used = await readsToday(admin, brandId);
    const left = (targetId: string | null): number => {
      const t = targets.find((x) => x.id === targetId);
      if (!t || !t.enabled) return -1;
      const budget = budgetForProvider(t.provider);
      return budget === null ? Number.MAX_SAFE_INTEGER : budget - (used.get(t.id) ?? 0);
    };
    const options: CopyChoice[] = [
      { assetId, targetId: (original as { storage_target_id: string | null }).storage_target_id, left: left((original as { storage_target_id: string | null }).storage_target_id) },
      ...(copies as { id: string; storage_target_id: string | null }[]).map((c) => ({ assetId: c.id, targetId: c.storage_target_id, left: left(c.storage_target_id) })),
    ];
    return chooseCopy(options)?.assetId ?? assetId;
  } catch {
    return assetId;
  }
}

// Every copy of a file (the original first), for checking whether any of
// them can still be read today.
export async function copiesOf(admin: SupabaseClient, assetId: string): Promise<string[]> {
  const { data } = await admin.from("media_assets").select("id").contains("tags", [mirrorOf(assetId)]);
  return [assetId, ...((data ?? []) as { id: string }[]).map((r) => r.id)];
}

// Once a post is out on every channel its second copies are not needed.
export async function dropMirrorsOfPost(admin: SupabaseClient, brandId: string, contentId: string): Promise<number> {
  const { data } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").eq("brand_id", brandId).contains("tags", [mirrorPost(contentId)]);
  const list = (data ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[];
  await dropAssets(admin, brandId, list);
  return list.length;
}
