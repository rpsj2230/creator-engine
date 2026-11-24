import { hasSlides } from "./slides-queue";

// A carousel's video is made of its slides, so it waits while they are still
// being drawn. Slides that failed, or a post with none, do not hold it back:
// the video is then built from pictures as for any other post.
export const waitsForSlides = (row: { format?: string | null; slides_status?: string | null }): boolean =>
  hasSlides(row.format) && (row.slides_status === "pending" || row.slides_status === "rendering");
