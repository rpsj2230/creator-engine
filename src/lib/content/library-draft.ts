import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lintDraft } from "./lint";
import { attachMatchingMedia } from "./media-attach";
import { categoryFor, type Exemplar } from "./templates";
import { queueSlides } from "@/lib/media/slides-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export type LibraryDraft = { ok: true; contentId: string; existed: boolean } | { ok: false; error: string };

// Turns one ready-made library post into a real post awaiting approval. No AI
// is involved: the words are copied as written, checked by the linter, then
// voiced (a video) or queued for slide images (a carousel or image post) like
// any other post. Used by "Use this post now" and by the start-to-end test.
export async function createLibraryPost(client: SupabaseClient, opts: { brandId: string; userId: string; post: Exemplar }): Promise<LibraryDraft> {
  const { brandId, userId, post } = opts;
  const { data: existing } = await client.from("content_items").select("id").eq("brand_id", brandId).eq("title", post.title).limit(1);
  if (existing?.[0]) return { ok: true, contentId: existing[0].id as string, existed: true };

  // File it under the brand's own pillar for the same topic, when there is one.
  const { data: pillars } = await client.from("content_pillars").select("id, name").eq("brand_id", brandId).order("created_at", { ascending: true });
  const pillar = post.category === "general" ? null : (pillars ?? []).find((p) => categoryFor(String(p.name)) === post.category);

  const lint = lintDraft(
    { hook: post.hook, script: post.script, caption: post.caption, hashtags: post.hashtags, mediaIds: [] },
    { format: post.format, language: post.language, hasSources: false },
  );
  const values: Record<string, unknown> = {
    brand_id: brandId,
    pillar_id: pillar?.id ?? null,
    title: post.title,
    format: post.format,
    language: post.language,
    hook: post.hook,
    script: post.script,
    caption: post.caption,
    hashtags: post.hashtags,
    status: "ready_for_approval",
    quality_score: lint.score,
    quality_blocked: false,
    quality_summary: "A ready-made post from the evergreen library. No AI model was used.",
    written_by: "library",
    created_by: userId,
  };
  let { data: item, error } = await client.from("content_items").insert(values).select("id").single();
  // The written_by column needs migration 0022; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /written_by/.test(error.message))) {
    delete values.written_by;
    ({ data: item, error } = await client.from("content_items").insert(values).select("id").single());
  }
  if (error || !item) return { ok: false, error: error?.message ?? "Could not create the post." };
  const contentId = item.id as string;

  await client.from("content_versions").insert({
    content_id: contentId,
    brand_id: brandId,
    version: 1,
    title: post.title,
    hook: post.hook,
    script: post.script,
    caption: post.caption,
    author: "agent",
    note: "From the built-in evergreen library (no AI used)",
    created_by: userId,
  });

  // Give the video real visuals: the owner's own media that fits this post.
  await attachMatchingMedia(client, { contentId, brandId, post: { title: post.title, hook: post.hook, script: post.script, hashtags: post.hashtags, category: post.category } });

  // A carousel or image post gets its slide images drawn by the worker.
  await queueSlides(client, contentId, post.format);

  // The review record and the voiceover are written by the server role, so they
  // are added only when the secret key is configured. Both are best effort.
  if (adminConfigured()) {
    await createAdminClient().from("content_reviews").insert({
      content_id: contentId,
      brand_id: brandId,
      attempt: 1,
      reviewer: "linter",
      model: "rules",
      score: lint.score,
      breakdown: {},
      issues: [],
      blocking: false,
    });
    // A short video is voiced; so is a carousel, whose video is made from its
    // slides and goes to YouTube and beside the slides on the other channels.
    if (post.format === "short_video" || post.format === "carousel") {
      try {
        const { generateVoiceover } = await import("@/lib/media/voiceover");
        await generateVoiceover(contentId, userId);
      } catch {
        // A voice failure does not undo the post; it can be voiced from its page.
      }
    }
  }
  return { ok: true, contentId, existed: false };
}
