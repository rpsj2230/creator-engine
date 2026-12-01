"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { CLIP_BLOCK_ACTION } from "@/lib/media/clip-library-core";

// Block or unblock a stock clip in the clip library: a blocked clip is never
// used in a video again (it is left out of every search as well).
async function setBlocked(formData: FormData, blocked: boolean): Promise<{ ok: boolean; message: string }> {
  const clipId = String(formData.get("clip") ?? "");
  if (!/^(pexels|pixabay|coverr)-video:[A-Za-z0-9_-]{1,64}$/.test(clipId)) return { ok: false, message: "That clip was not found." };
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "Only the brand's editors can change the clip library." };
  const user = await getUser();
  const supabase = await createClient();
  const title = String(formData.get("title") ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: CLIP_BLOCK_ACTION, entity_type: "stock_clip", details: { clipId, blocked, title } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/brain/media");
  return { ok: true, message: blocked ? "Blocked. This clip will not be used in any video again." : "Unblocked. The clip can be used again." };
}

export async function blockClip(formData: FormData) {
  return setBlocked(formData, true);
}

export async function unblockClip(formData: FormData) {
  return setBlocked(formData, false);
}
