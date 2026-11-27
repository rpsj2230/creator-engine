import { describe, expect, it } from "vitest";
import { isClosedPost, latestMarks, markedAt, splitRejected } from "@/lib/content/closed-core";

const row = (entity_id: string, closed: boolean, created_at: string) => ({ entity_id, details: { closed }, created_at });

describe("closed rejected posts", () => {
  it("takes each post's newest mark (rows come newest first)", () => {
    const marks = latestMarks([row("a", false, "2026-11-27T10:00:00Z"), row("a", true, "2026-11-26T10:00:00Z"), row("b", true, "2026-11-25T10:00:00Z")]);
    expect(marks.get("a")).toEqual({ closed: false, at: "2026-11-27T10:00:00Z" });
    expect(marks.get("b")).toEqual({ closed: true, at: "2026-11-25T10:00:00Z" });
  });

  it("reads a missing or odd details value as open", () => {
    const marks = latestMarks([{ entity_id: "a", details: null, created_at: "2026-11-27T10:00:00Z" }, { entity_id: "b", details: { closed: "yes" }, created_at: "2026-11-27T10:00:00Z" }]);
    expect(marks.get("a")?.closed).toBe(false);
    expect(marks.get("b")?.closed).toBe(false);
  });

  it("counts only a post that is still rejected as closed", () => {
    const mark = { closed: true, at: "2026-11-27T10:00:00Z" };
    expect(isClosedPost("rejected", mark)).toBe(true);
    // Brought back: open, even with an old close mark.
    expect(isClosedPost("ready_for_approval", mark)).toBe(false);
    expect(isClosedPost("rejected", undefined)).toBe(false);
  });

  it("a post rejected again after it was closed comes back to review", () => {
    // Closed, brought back, then rejected again: the rejection writes an open mark.
    const marks = latestMarks([row("a", false, "2026-11-28T09:00:00Z"), row("a", true, "2026-11-27T10:00:00Z")]);
    expect(isClosedPost("rejected", marks.get("a"))).toBe(false);
  });

  it("splits rejected posts into To review and Closed, ignoring others", () => {
    const posts = [
      { id: "a", status: "rejected" },
      { id: "b", status: "rejected" },
      { id: "c", status: "rejected" },
      { id: "d", status: "approved" },
    ];
    const marks = latestMarks([row("b", true, "2026-11-27T10:00:00Z"), row("c", false, "2026-11-27T10:00:00Z"), row("d", true, "2026-11-27T10:00:00Z")]);
    const { toReview, closed } = splitRejected(posts, marks);
    expect(toReview.map((p) => p.id)).toEqual(["a", "c"]);
    expect(closed.map((p) => p.id)).toEqual(["b"]);
  });

  it("dates a post by its mark, or by its last change when rejected before marks were kept", () => {
    expect(markedAt({ closed: false, at: "2026-11-27T10:00:00Z" }, "2026-11-01T00:00:00Z")).toBe("2026-11-27T10:00:00Z");
    expect(markedAt(undefined, "2026-11-01T00:00:00Z")).toBe("2026-11-01T00:00:00Z");
    expect(markedAt(undefined, null)).toBeNull();
  });
});
