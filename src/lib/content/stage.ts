// Where a post is in the owner's flow, for every list, badge and calendar:
// written and reviewed by AI → Awaiting approval (step 1, the script) →
// Video being made → Ready to schedule (step 2, watch the video) →
// Scheduled, or on the Reserve shelf → Published. The database keeps one
// "approved" status for everything after step 1; the stage adds what the
// video and the channels say. Pure: tested directly.

import { outputState } from "@/lib/media/build-missing-core";

export type Stage =
  | "draft"
  | "in_review"
  | "needs_revision"
  | "ready_for_approval"
  | "building"
  | "ready_to_schedule"
  | "reserve"
  | "scheduled"
  | "published"
  | "publish_failed"
  | "rejected";

export const STAGE_LABEL: Record<Stage, string> = {
  draft: "Being written",
  in_review: "In AI review",
  needs_revision: "Needs your edits",
  ready_for_approval: "Awaiting approval",
  building: "Video being made",
  ready_to_schedule: "Ready to schedule",
  reserve: "Reserve",
  scheduled: "Scheduled",
  published: "Published",
  publish_failed: "Publishing failed",
  rejected: "Rejected",
};

export const STAGE_TONE: Partial<Record<Stage, string>> = {
  needs_revision: "border-danger text-danger",
  ready_for_approval: "border-warn text-warn",
  building: "",
  ready_to_schedule: "border-warn text-warn",
  reserve: "border-accent text-accent",
  scheduled: "border-accent text-accent",
  published: "border-ok text-ok",
  publish_failed: "border-danger text-danger",
  rejected: "border-danger text-danger",
};

// Dot colour per stage for the calendar chips (readable on light and dark).
export const STAGE_DOT: Record<Stage, string> = {
  draft: "#94a3b8",
  in_review: "#a855f7",
  needs_revision: "#ef4444",
  ready_for_approval: "#f59e0b",
  building: "#64748b",
  ready_to_schedule: "#f97316",
  reserve: "#0ea5e9",
  scheduled: "#3b82f6",
  published: "#16a34a",
  publish_failed: "#dc2626",
  rejected: "#cbd5e1",
};

// The flow in order, for the pipeline strip and the calendar legend.
export const STAGE_ORDER: Stage[] = ["draft", "in_review", "needs_revision", "ready_for_approval", "building", "ready_to_schedule", "scheduled", "reserve", "published"];

export type StageInput = {
  status: string;
  proposed_date?: string | null;
  format?: string | null;
  video_asset_id?: string | null;
  render_status?: string | null;
  slide_asset_ids?: string[] | null;
  slides_status?: string | null;
};

// `jobs` are the post's publishing jobs (any channel); leave undefined when
// they were not read, and an approved post is then judged by its video alone.
export function postStage(item: StageInput, jobs?: { status: string }[]): Stage {
  const status = item.status;
  if (status === "published") return "published";
  if (status === "rejected") return "rejected";
  if (status === "draft" || status === "in_review" || status === "needs_revision" || status === "ready_for_approval") return status;
  if (status !== "approved") return "draft";
  const list = jobs ?? [];
  if (list.length > 0 && list.every((j) => j.status === "published" || j.status === "canceled") && list.some((j) => j.status === "published")) return "published";
  if (list.some((j) => j.status === "queued" || j.status === "publishing")) return "scheduled";
  if (list.some((j) => j.status === "failed") && !list.some((j) => j.status === "published")) return "publish_failed";
  if (list.some((j) => j.status === "published")) return "published";
  const output = outputState({
    format: item.format ?? null,
    hasVideo: Boolean(item.video_asset_id),
    renderStatus: item.render_status ?? null,
    slideCount: (item.slide_asset_ids ?? []).length,
    slidesStatus: item.slides_status ?? null,
  });
  if (!output.ready) return "building";
  return item.proposed_date ? "ready_to_schedule" : "reserve";
}

// The calendar's order inside one day: scheduled (and published) posts first,
// then approved ones not scheduled yet, then those waiting for approval, then
// those still being written, and rejected last. Same group: by posting time.
const CALENDAR_RANK: Record<Stage, number> = {
  scheduled: 0,
  published: 0,
  publish_failed: 0,
  ready_to_schedule: 1,
  building: 1,
  reserve: 1,
  ready_for_approval: 2,
  needs_revision: 2,
  in_review: 3,
  draft: 3,
  rejected: 4,
};
export function calendarOrder<T>(items: T[], stage: (item: T) => Stage, time: (item: T) => string | null | undefined): T[] {
  return items
    .map((item, i) => ({ item, i, rank: CALENDAR_RANK[stage(item)] ?? 3, at: time(item) ?? "9999" }))
    .sort((a, b) => a.rank - b.rank || a.at.localeCompare(b.at) || a.i - b.i)
    .map(({ item }) => item);
}
