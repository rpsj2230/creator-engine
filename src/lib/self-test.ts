import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLibraryPost } from "./content/library-draft";
import { loadPlaybook } from "./content/playbook-load";
import type { Exemplar } from "./content/templates";

export type SelfTest = {
  created: { title: string; format: string; contentId: string }[];
  // Why a part of the test was not started, in plain words.
  notes: string[];
};

// The start-to-end test: makes one real video post and one real carousel from
// the built-in library, which needs no AI model. Each is then voiced, built
// and drawn by the same workers as any other post, so when both arrive with
// the brand's watermark the whole production line is proven. The posts wait
// for approval like any other and are never published by the test.
export async function startSelfTest(admin: SupabaseClient, brand: { id: string; created_by: string; primary_language?: string | null }): Promise<SelfTest> {
  const library = (await loadPlaybook(admin, brand.id)).library;
  const { data: mine } = await admin.from("content_items").select("title").eq("brand_id", brand.id).limit(2000);
  const used = new Set(((mine ?? []) as { title: string }[]).map((r) => r.title));
  const hindi = /^hi/i.test(String(brand.primary_language ?? ""));
  // The brand's main language first, so the test looks like a normal post.
  const pick = (format: Exemplar["format"]): Exemplar | undefined => {
    const free = library.filter((p) => p.format === format && !used.has(p.title));
    return free.find((p) => (p.language === "Hindi") === hindi) ?? free[0];
  };

  const result: SelfTest = { created: [], notes: [] };
  for (const [format, name] of [["short_video", "video"], ["carousel", "carousel"]] as const) {
    const post = pick(format);
    if (!post) {
      result.notes.push(`Every ready-made ${name} post is already in your content, so no new ${name} was made. Open one of them in Content to see its result.`);
      continue;
    }
    const made = await createLibraryPost(admin, { brandId: brand.id, userId: brand.created_by, post });
    if (!made.ok) result.notes.push(`The test ${name} could not be created: ${made.error}`);
    else result.created.push({ title: post.title, format, contentId: made.contentId });
  }
  return result;
}
