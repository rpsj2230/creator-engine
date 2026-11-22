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
  published: "border-accent text-accent",
  rejected: "border-danger text-danger",
  needs_revision: "border-danger text-danger",
};

export const FORMAT_LABEL: Record<string, string> = {
  short_video: "Short video",
  carousel: "Carousel",
  image: "Image",
  text: "Text post",
};

export const PLATFORMS = ["YouTube", "Instagram", "Facebook", "WhatsApp"];
