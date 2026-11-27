import { describe, expect, it } from "vitest";
import { postStage } from "@/lib/content/stage";
import { reserveMessage, shelfOrder } from "@/lib/content/reserve";
import { approvalProblem } from "@/lib/content/approval-error";

const approved = { status: "approved", format: "short_video", proposed_date: "2026-12-05" };

describe("post stage", () => {
  it("keeps the early statuses", () => {
    expect(postStage({ status: "draft" })).toBe("draft");
    expect(postStage({ status: "in_review" })).toBe("in_review");
    expect(postStage({ status: "needs_revision" })).toBe("needs_revision");
    expect(postStage({ status: "ready_for_approval" })).toBe("ready_for_approval");
    expect(postStage({ status: "rejected" })).toBe("rejected");
    expect(postStage({ status: "published" })).toBe("published");
  });

  it("splits approved by video, date and channels", () => {
    expect(postStage({ ...approved, render_status: "rendering" }, [])).toBe("building");
    expect(postStage({ ...approved }, [])).toBe("building");
    expect(postStage({ ...approved, video_asset_id: "v", render_status: "done" }, [])).toBe("ready_to_schedule");
    expect(postStage({ ...approved, proposed_date: null, video_asset_id: "v", render_status: "done" }, [])).toBe("reserve");
    expect(postStage({ ...approved, video_asset_id: "v" }, [{ status: "queued" }, { status: "queued" }])).toBe("scheduled");
    expect(postStage({ ...approved, video_asset_id: "v" }, [{ status: "published" }, { status: "queued" }])).toBe("scheduled");
    expect(postStage({ ...approved, video_asset_id: "v" }, [{ status: "published" }, { status: "canceled" }])).toBe("published");
    expect(postStage({ ...approved, video_asset_id: "v" }, [{ status: "failed" }])).toBe("publish_failed");
    expect(postStage({ ...approved, video_asset_id: "v" }, [{ status: "published" }, { status: "failed" }])).toBe("published");
  });

  it("a carousel is ready with its slides", () => {
    expect(postStage({ status: "approved", format: "carousel", proposed_date: "2026-12-05", slide_asset_ids: ["a", "b"], slides_status: "done" }, [])).toBe("ready_to_schedule");
  });
});

describe("reserve shelf", () => {
  it("uses posts the owner has just put in reserve last", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(shelfOrder(rows, new Set(["a"])).map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(shelfOrder(rows, new Set()).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("says what happened", () => {
    expect(reserveMessage("“X”", "approved", 3)).toMatch(/in reserve: no date, not scheduled\. Its scheduled publishing is cancelled/);
    expect(reserveMessage("“X”", "ready_for_approval", 0)).toMatch(/Once you approve it/);
  });
});

describe("approval refusals", () => {
  it("explains the old 85 rule", () => {
    expect(approvalProblem("Content scoring under 85 cannot be approved")).toMatch(/migration 0034/);
    expect(approvalProblem("Save changes before approving")).toBe("Save changes before approving");
  });
});

describe("the calendar's order inside a day", () => {
  it("puts scheduled first, then approved, then waiting, then being written, rejected last; each by time", async () => {
    const { calendarOrder } = await import("@/lib/content/stage");
    type P = { id: string; stage: import("@/lib/content/stage").Stage; at: string | null };
    const posts: P[] = [
      { id: "draft", stage: "draft", at: "09:00" },
      { id: "approved-late", stage: "ready_to_schedule", at: "18:00" },
      { id: "scheduled-late", stage: "scheduled", at: "19:00" },
      { id: "rejected", stage: "rejected", at: "08:00" },
      { id: "waiting", stage: "ready_for_approval", at: "07:00" },
      { id: "scheduled-early", stage: "scheduled", at: "08:30" },
      { id: "building", stage: "building", at: null },
      { id: "published", stage: "published", at: "10:00" },
    ];
    expect(calendarOrder(posts, (p) => p.stage, (p) => p.at).map((p) => p.id)).toEqual([
      "scheduled-early",
      "published",
      "scheduled-late",
      "approved-late",
      "building",
      "waiting",
      "draft",
      "rejected",
    ]);
  });
});
