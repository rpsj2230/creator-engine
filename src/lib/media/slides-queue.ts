import type { SupabaseClient } from "@supabase/supabase-js";

// Marks generated slide images, so they are never offered as scene visuals.
export const SLIDE_TAG = "generated-slide";

// Formats whose words are drawn as slide images.
export const SLIDE_FORMATS = ["carousel", "image"];
export const hasSlides = (format: string | null | undefined): boolean => SLIDE_FORMATS.includes(String(format ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_"));

// Asks the worker to draw (or redraw) a post's slide images. Called whenever
// the words of a carousel or image post are written or changed; a post in any
// other format is marked as having no slides. Best effort: before migration
// 0025 the columns do not exist and this quietly does nothing.
export async function queueSlides(client: SupabaseClient, contentId: string, format: string | null | undefined): Promise<void> {
  try {
    await client
      .from("content_items")
      .update(hasSlides(format) ? { slides_status: "pending", slides_error: null } : { slides_status: "none", slides_error: null })
      .eq("id", contentId);
    if (hasSlides(format)) {
      const { startRenderWorker } = await import("@/lib/worker-dispatch");
      await startRenderWorker();
    }
  } catch {
    // Never let slide queueing stop the post from being saved.
  }
}
