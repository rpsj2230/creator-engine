"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getActiveBrand, getUser } from "@/lib/brand";
import { GB } from "@/lib/storage/keys";
import { loadTargets } from "@/lib/storage";
import { TeraboxClient } from "@/lib/storage/terabox";
import { ARCHIVE_SETTINGS_ACTION, KIND_TEXT, TERABOX_BASE, TERABOX_BUCKET, TeraboxError, parseArchiveSettings, parseTeraboxCookie } from "@/lib/storage/terabox-core";
import { archiveTarget, bringBack, checkArchive, moveDueVideos, readArchiveSettings, recordArchiveHealth, teraboxFor } from "@/lib/storage/archive";

type Result = { ok: boolean; message: string };

const explain = (error: unknown): string => {
  if (error instanceof TeraboxError) return `${KIND_TEXT[error.kind].title}: ${error.message}`;
  return error instanceof Error ? error.message : "Something went wrong.";
};

async function ownerBrand() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return null;
  return brand;
}

// Connects the owner's TeraBox account: the login is checked with a full
// round trip (a tiny file uploaded, found and deleted) before it is saved.
export async function connectTerabox(formData: FormData): Promise<Result> {
  const brand = await ownerBrand();
  if (!brand) return { ok: false, message: "Only the brand owner can connect TeraBox." };
  const cookie = parseTeraboxCookie(String(formData.get("cookie") ?? ""));
  if (!cookie) return { ok: false, message: "Paste the value of the “ndus” cookie from terabox.com (a long text of letters and numbers)." };
  const supabase = await createClient();
  if (archiveTarget(await loadTargets(supabase, brand.id))) return { ok: false, message: "TeraBox is already connected. Use “Update login” to change the login." };
  let quota: { total: number; used: number } | null;
  try {
    quota = await new TeraboxClient(cookie).probe();
  } catch (error) {
    return { ok: false, message: `TeraBox could not be connected. ${explain(error)}` };
  }
  const { data: created, error } = await supabase
    .from("storage_targets")
    .insert({ brand_id: brand.id, name: "TeraBox archive", provider: "terabox", endpoint: TERABOX_BASE, region: "auto", bucket: TERABOX_BUCKET, capacity_bytes: quota?.total ?? 1024 * GB, priority: 900 })
    .select("id")
    .single();
  if (error || !created) {
    if (/invalid input value for enum/i.test(error?.message ?? "")) {
      return { ok: false, message: "The database needs one small update first: in Supabase → SQL Editor run  alter type public.storage_provider add value if not exists 'terabox';  then connect again." };
    }
    return { ok: false, message: error?.message ?? "Could not save the connection." };
  }
  const { error: secretError } = await supabase.rpc("set_storage_target_secret", { p_target: created.id, p_secret: JSON.stringify({ cookie }) });
  if (secretError) {
    await supabase.from("storage_targets").delete().eq("id", created.id);
    return { ok: false, message: `Could not save the login: ${secretError.message}` };
  }
  const user = await getUser();
  const days = String(formData.get("afterDays") ?? "30");
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: ARCHIVE_SETTINGS_ACTION, entity_type: "brand", entity_id: brand.id, details: parseArchiveSettings({ afterDays: Number(days) }) });
  await recordArchiveHealth(createAdminClient(), brand.id, { ok: true });
  revalidatePath("/storage");
  return { ok: true, message: `TeraBox is connected${quota ? ` (${Math.round(quota.used / GB)} GB of ${Math.round(quota.total / GB)} GB used)` : ""}. Published videos move there by themselves.` };
}

// A new login after the old one expired (or the owner signed out of TeraBox).
export async function updateTeraboxLogin(formData: FormData): Promise<Result> {
  const brand = await ownerBrand();
  if (!brand) return { ok: false, message: "Only the brand owner can change the TeraBox login." };
  const cookie = parseTeraboxCookie(String(formData.get("cookie") ?? ""));
  if (!cookie) return { ok: false, message: "Paste the value of the “ndus” cookie from terabox.com." };
  const supabase = await createClient();
  const target = archiveTarget(await loadTargets(supabase, brand.id));
  if (!target) return { ok: false, message: "TeraBox is not connected yet." };
  try {
    await new TeraboxClient(cookie).probe();
  } catch (error) {
    return { ok: false, message: `That login does not work: ${explain(error)}` };
  }
  const { error } = await supabase.rpc("set_storage_target_secret", { p_target: target.id, p_secret: JSON.stringify({ cookie }) });
  if (error) return { ok: false, message: `Could not save the login: ${error.message}` };
  await recordArchiveHealth(createAdminClient(), brand.id, { ok: true });
  revalidatePath("/storage");
  revalidatePath("/needs-me");
  return { ok: true, message: "The TeraBox login is updated and works. The archive carries on." };
}

export async function saveArchiveSettings(formData: FormData): Promise<Result> {
  const brand = await ownerBrand();
  if (!brand) return { ok: false, message: "Only the brand owner can change this." };
  const settings = parseArchiveSettings({ afterDays: Number(formData.get("afterDays")) });
  const supabase = await createClient();
  const user = await getUser();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: ARCHIVE_SETTINGS_ACTION, entity_type: "brand", entity_id: brand.id, details: settings });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/storage");
  return { ok: true, message: settings.afterDays ? `Published videos move to TeraBox ${settings.afterDays} days after they went out on every channel.` : "Moving to TeraBox is paused. Videos already there stay there and still play." };
}

// Moves the videos that are due now, without waiting for the worker.
export async function moveToArchiveNow(): Promise<Result> {
  const brand = await ownerBrand();
  if (!brand) return { ok: false, message: "Only the brand owner can do this." };
  const admin = createAdminClient();
  const settings = await readArchiveSettings(admin, brand.id);
  if (!settings.afterDays) return { ok: false, message: "Choose after how many days videos move, then press this again." };
  const r = await moveDueVideos(admin, brand.id, { deadline: Date.now() + 240_000, max: 20, afterDays: settings.afterDays });
  revalidatePath("/storage");
  if (r.moved === 0 && r.failed === 0) return { ok: true, message: "Nothing is due to move yet." };
  const mb = Math.round((r.bytes / 1048576) * 10) / 10;
  const parts = [`Moved ${r.moved} video${r.moved === 1 ? "" : "s"} (${mb} MB) to TeraBox`];
  if (r.left > 0) parts.push(`${r.left} more are due and move on the next passes`);
  if (r.error) parts.push(`stopped: ${r.error}`);
  return { ok: r.failed === 0, message: `${parts.join("; ")}.` };
}

// Checks the connection now (after fixing something, or to be sure).
export async function checkTeraboxNow(): Promise<Result> {
  const brand = await ownerBrand();
  if (!brand) return { ok: false, message: "Only the brand owner can do this." };
  const admin = createAdminClient();
  const target = archiveTarget(await loadTargets(admin, brand.id));
  if (!target) return { ok: false, message: "TeraBox is not connected." };
  try {
    await (await teraboxFor(target)).probe();
  } catch (error) {
    await recordArchiveHealth(admin, brand.id, { ok: false, error });
    revalidatePath("/storage");
    return { ok: false, message: explain(error) };
  }
  const check = await checkArchive(admin, brand.id, target);
  revalidatePath("/storage");
  if (check.passed) return { ok: true, message: "TeraBox works: a test file was uploaded, found and deleted, and an archived video (if any) plays back as the app plays it." };
  return { ok: false, message: check.message ?? "TeraBox did not pass the check." };
}

export async function bringBackVideo(formData: FormData): Promise<Result> {
  const brand = await ownerBrand();
  if (!brand) return { ok: false, message: "Only the brand owner can do this." };
  const assetId = String(formData.get("assetId") ?? "");
  const r = await bringBack(createAdminClient(), brand.id, assetId);
  if (r.ok) revalidatePath(`/content/${String(formData.get("postId") ?? "")}`);
  return r;
}
