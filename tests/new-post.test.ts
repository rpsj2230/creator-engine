import { describe, expect, it } from "vitest";
import { parseLinks, parseTime, postToMove, referenceBrief, selfApproves } from "@/lib/content/new-post-core";
import { matchMedia } from "@/lib/content/media-match";

describe("New post", () => {
  it("finds the links the owner gave, cleaned and without repeats", () => {
    const text = "Watch https://www.youtube.com/watch?v=abc123, and this (https://example.com/article). Again: https://www.youtube.com/watch?v=abc123 not-a-link";
    expect(parseLinks(text)).toEqual(["https://www.youtube.com/watch?v=abc123", "https://example.com/article"]);
    expect(parseLinks("")).toEqual([]);
  });

  it("writes the brief from notes, links and what the reference pictures show", () => {
    const brief = referenceBrief({
      notes: "Mention the 182-day rule.",
      links: ["https://example.com/tax"],
      pictures: [{ title: "screenshot.png", description: "A table of tax slabs for NRIs" }, { title: "", description: null }],
    });
    expect(brief).toContain("Mention the 182-day rule.");
    expect(brief).toContain("- https://example.com/tax");
    expect(brief).toContain("do not copy the wording");
    expect(brief).toContain("- A table of tax slabs for NRIs");
    expect(referenceBrief({ notes: "", links: [], pictures: [] })).toBe("");
    expect(referenceBrief({ notes: "x".repeat(5000), links: [], pictures: [] }).length).toBe(4000);
  });

  it("reads a posting time", () => {
    expect(parseTime("7:30")).toBe("07:30");
    expect(parseTime("19:05")).toBe("19:05");
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("")).toBeNull();
  });

  it("moves the newest planned post to make room, never a published, scheduled or owner-dated one", () => {
    const day = [
      { id: "old", status: "draft", createdAt: "2026-11-01", scheduled: false, ownerDated: false },
      { id: "new", status: "ready_for_approval", createdAt: "2026-11-20", scheduled: false, ownerDated: false },
      { id: "sched", status: "approved", createdAt: "2026-11-25", scheduled: true, ownerDated: false },
      { id: "mine", status: "draft", createdAt: "2026-11-26", scheduled: false, ownerDated: true },
      { id: "out", status: "published", createdAt: "2026-11-27", scheduled: false, ownerDated: false },
    ];
    expect(postToMove(day)).toBe("new");
    expect(postToMove(day.filter((p) => p.id !== "new" && p.id !== "old"))).toBeNull();
  });

  it("lets a post the owner wrote skip approval only when the checks pass", () => {
    expect(selfApproves(90, false)).toBe(true);
    expect(selfApproves(85, false)).toBe(true);
    expect(selfApproves(84, false)).toBe(false);
    expect(selfApproves(95, true)).toBe(false);
  });

  it("never offers reference pictures for other videos", () => {
    const media = [
      { id: "ref", kind: "image", title: "Tax table screenshot", description: "tax table", tags: ["reference", "tax"] },
      { id: "own", kind: "image", title: "Tax office photo", description: "tax office", tags: ["tax"] },
    ];
    expect(matchMedia({ title: "Tax for NRIs", hook: "tax", hashtags: [], category: "general" }, media)).toEqual(["own"]);
  });
});
