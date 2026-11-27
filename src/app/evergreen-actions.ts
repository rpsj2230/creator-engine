"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand, getUser } from "@/lib/brand";
import { createLibraryPost } from "@/lib/content/library-draft";
import { loadPlaybook } from "@/lib/content/playbook-load";
import { adminConfigured } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const PATH = "/brain/evergreen";
const go = (kind: "notice" | "error", message: string): never => redirect(`${PATH}?${kind}=${encodeURIComponent(message)}`);

// Writes one more evergreen post now (the scheduled job does this twice a week).
// The writing takes a few minutes, so it is started in the background and this
// returns at once: closing or leaving the page does not stop it, and a
// notification says how it ended.
export async function writeEvergreenNow() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can do this.");
  if (!adminConfigured()) go("error", "The server is missing SUPABASE_SECRET_KEY, so AI work cannot run yet.");
  const { kickApp } = await import("@/lib/worker-dispatch");
  const started = await kickApp(`/api/cron/evergreen?brand=${brand.id}`);
  if (!started) {
    // No way to reach the background route (for example in local development): do it here.
    const user = await getUser();
    const { topUpEvergreen } = await import("@/lib/content/evergreen-run");
    const result = await topUpEvergreen(brand.id, user.id, { max: 1 });
    revalidatePath(PATH);
    if (result.written.length > 0) go("notice", `Added “${result.written[0]}” to your evergreen bank.`);
    go("error", result.stopped ?? "Nothing was added: every pillar already has its reserve, or the draft did not pass review. Try again later.");
  }
  go("notice", "Started. A new evergreen post is being written and reviewed in the background, which takes a few minutes. You can leave this page; a notification (the bell) tells you when it is added, or why it was not.");
}

// Removes an unused post from the bank.
export async function deleteEvergreen(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can remove posts.");
  const supabase = await createClient();
  const { error } = await supabase.from("evergreen_posts").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id).is("used_content_id", null);
  if (error) go("error", error.message);
  revalidatePath(PATH);
  go("notice", "Removed from the bank.");
}

// Turns one post from the built-in library into a real post awaiting approval,
// so the owner can use the library on demand rather than only when AI is down.
// No AI is involved: the words are copied as written, checked by the linter,
// labelled "Evergreen post · no AI", and then voiced like any other post.
export async function draftFromLibrary(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can do this.");
  const user = await getUser();
  const supabase = await createClient();
  // The post as this brand has it: the owner's edit if there is one.
  const post = (await loadPlaybook(supabase, brand.id)).library.find((p) => p.key === String(formData.get("key") ?? ""));
  if (!post) go("error", "That library post is switched off or no longer exists.");
  const picked = post!;

  const made = await createLibraryPost(supabase, { brandId: brand.id, userId: user.id, post: picked });
  if (!made.ok) go("error", made.error);
  const { contentId, existed } = made as Extract<typeof made, { ok: true }>;
  if (existed) redirect(`/content/${contentId}?notice=${encodeURIComponent("This library post is already in your content.")}`);

  revalidatePath("/", "layout");
  redirect(`/content/${contentId}?notice=${encodeURIComponent(`Added “${picked.title}” from the built-in library. Review it, set a date, then approve.`)}`);
}
