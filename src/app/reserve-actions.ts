"use server";

import { revalidatePath } from "next/cache";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

const FORMATS = new Set(["short_video", "carousel", "long_video"]);

// "Add a reserve post" on the Reserve shelf page: the owner's own words (or
// ChatGPT's, pasted), no date, no AI. Answered in place.
export async function createReservePost(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to add posts." };
  const text = (key: string, max: number) => String(formData.get(key) ?? "").replace(/\r/g, "").trim().slice(0, max);
  const title = text("title", 200).replace(/\s+/g, " ");
  if (title.length < 4) return { ok: false, message: "Give the post a title (at least 4 characters)." };
  const format = FORMATS.has(text("format", 20)) ? text("format", 20) : "short_video";
  const pillar = text("pillar_id", 40);
  const hashtags = [...new Set(text("hashtags", 400).split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter((h) => /^[\p{L}\p{N}_]{2,40}$/u.test(h)))].slice(0, 12);
  const supabase = await createClient();
  const user = await getUser();
  const { createOwnerPost } = await import("@/lib/content/owner-post");
  const result = await createOwnerPost(supabase, brand, user.id, {
    title,
    format,
    pillarId: /^[0-9a-f-]{36}$/i.test(pillar) ? pillar : null,
    hook: text("hook", 300),
    script: text("script", 6000),
    caption: text("caption", 2200),
    hashtags,
  });
  if (result.ok) revalidatePath("/", "layout");
  return { ok: result.ok, message: result.message };
}
