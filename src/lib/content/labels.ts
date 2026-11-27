export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  in_review: "In AI review",
  needs_revision: "Needs your edits",
  ready_for_approval: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
  published: "Published",
};

export const STATUS_TONE: Record<string, string> = {
  ready_for_approval: "border-warn text-warn",
  approved: "border-accent text-accent",
  published: "border-ok text-ok",
  rejected: "border-danger text-danger",
  needs_revision: "border-danger text-danger",
};

export const FORMAT_LABEL: Record<string, string> = {
  short_video: "Short video",
  long_video: "Long video (YouTube)",
  carousel: "Carousel",
  image: "Image",
  text: "Text post",
};

export const PLATFORMS = ["YouTube", "Instagram", "Facebook", "LinkedIn", "WhatsApp"];

// Dot colour per status for the calendar chips (readable on light and dark).
export const STATUS_DOT: Record<string, string> = {
  draft: "#94a3b8",
  in_review: "#a855f7",
  needs_revision: "#ef4444",
  ready_for_approval: "#f59e0b",
  approved: "#3b82f6",
  published: "#16a34a",
  rejected: "#cbd5e1",
};

// The pipeline, in order, for the summary strip.
export const PIPELINE: { key: string; label: string }[] = [
  { key: "planned", label: "Planned" },
  { key: "in_review", label: "In AI review" },
  { key: "ready_for_approval", label: "Awaiting approval" },
  { key: "approved", label: "Approved" },
  { key: "published", label: "Published" },
];

// How a post's words were produced, shown wherever the post appears so the
// owner can always tell AI-written posts from ones prepared without AI.
export const WRITTEN_BY_LABEL: Record<string, string> = {
  ai: "Written by AI",
  library: "Evergreen post · no AI",
  reading_list: "Reading list · no AI",
  owner: "Written by you",
};
export const WRITTEN_BY_SHORT: Record<string, string> = { ai: "AI", library: "Evergreen", reading_list: "Reading list", owner: "You" };
