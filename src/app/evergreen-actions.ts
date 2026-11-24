"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand, getUser } from "@/lib/brand";
import { lintDraft } from "@/lib/content/lint";
import { loadPlaybook } from "@/lib/content/playbook-load";
import { attachMatchingMedia } from "@/lib/content/media-attach";
import { queueSlides } from "@/lib/media/slides-queue";
import { categoryFor } from "@/lib/content/templates";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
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

  const { data: existing } = await supabase.from("content_items").select("id").eq("brand_id", brand.id).eq("title", picked.title).limit(1);
  if (existing?.[0]) redirect(`/content/${existing[0].id}?notice=${encodeURIComponent("This library post is already in your content.")}`);

  // File it under the brand's own pillar for the same topic, when there is one.
  const { data: pillars } = await supabase.from("content_pillars").select("id, name").eq("brand_id", brand.id).order("created_at", { ascending: true });
  const pillar = picked.category === "general" ? null : (pillars ?? []).find((p) => categoryFor(String(p.name)) === picked.category);

  const lint = lintDraft(
    { hook: picked.hook, script: picked.script, caption: picked.caption, hashtags: picked.hashtags, mediaIds: [] },
    { format: picked.format, language: picked.language, hasSources: false },
  );
  const values: Record<string, unknown> = {
    brand_id: brand.id,
    pillar_id: pillar?.id ?? null,
    title: picked.title,
    format: picked.format,
    language: picked.language,
    hook: picked.hook,
    script: picked.script,
    caption: picked.caption,
    hashtags: picked.hashtags,
    status: "ready_for_approval",
    quality_score: lint.score,
    quality_blocked: false,
    quality_summary: "A ready-made post from the evergreen library. No AI model was used.",
    written_by: "library",
    created_by: user.id,
  };
  let { data: item, error } = await supabase.from("content_items").insert(values).select("id").single();
  // The written_by column needs migration 0022; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /written_by/.test(error.message))) {
    delete values.written_by;
    ({ data: item, error } = await supabase.from("content_items").insert(values).select("id").single());
  }
  if (error || !item) go("error", error?.message ?? "Could not create the post.");
  const contentId = item!.id as string;

  await supabase.from("content_versions").insert({
    content_id: contentId,
    brand_id: brand.id,
    version: 1,
    title: picked.title,
    hook: picked.hook,
    script: picked.script,
    caption: picked.caption,
    author: "agent",
    note: "From the built-in evergreen library (no AI used)",
    created_by: user.id,
  });

  // Give the video real visuals: the owner's own media that fits this post.
  await attachMatchingMedia(supabase, { contentId, brandId: brand.id, post: { title: picked.title, hook: picked.hook, script: picked.script, hashtags: picked.hashtags, category: picked.category } });

  // A carousel or image post gets its slide images drawn by the worker.
  await queueSlides(supabase, contentId, picked.format);

  // The review record and the voiceover are written by the server role, so they
  // are added only when the secret key is configured. Both are best effort.
  if (adminConfigured()) {
    await createAdminClient().from("content_reviews").insert({
      content_id: contentId,
      brand_id: brand.id,
      attempt: 1,
      reviewer: "linter",
      model: "rules",
      score: lint.score,
      breakdown: {},
      issues: [],
      blocking: false,
    });
    if (picked.format === "short_video") {
      try {
        const [{ generateVoiceover }, { voiceAvailable }] = await Promise.all([import("@/lib/media/voiceover"), import("@/lib/media/tts")]);
        if (voiceAvailable()) await generateVoiceover(contentId, user.id);
      } catch {
        // A voice failure does not undo the post; it can be voiced from its page.
      }
    }
  }

  revalidatePath("/", "layout");
  redirect(`/content/${contentId}?notice=${encodeURIComponent(`Added “${picked.title}” from the built-in library. Review it, set a date, then approve.`)}`);
}
