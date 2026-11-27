import { describe, expect, it } from "vitest";
import { NEW_CHATGPT_RULES_SINCE, REDO_NOTE, redoBlocked, redoNote } from "@/lib/content/chatgpt-written-core";

describe("Written with ChatGPT: rewriting with the newer rules", () => {
  it("asks for a new hook, the cover words and a script that pays off early, keeping the facts", () => {
    expect(REDO_NOTE).toContain("hook contest");
    expect(REDO_NOTE).toContain("cover words");
    expect(REDO_NOTE).toContain("first 10 seconds");
    expect(REDO_NOTE).toContain("Keep the topic, the facts and the sources");
  });

  it("keeps the owner's own note first and adds the request once", () => {
    expect(redoNote(null)).toBe(REDO_NOTE);
    expect(redoNote("  ")).toBe(REDO_NOTE);
    const once = redoNote("Mention the 2026 salary rule.");
    expect(once.startsWith("Mention the 2026 salary rule. ")).toBe(true);
    expect(once.endsWith(REDO_NOTE)).toBe(true);
    expect(redoNote(once)).toBe(once);
    expect(redoNote("x".repeat(3000)).length).toBeLessThanOrEqual(2000);
  });

  it("leaves out published, publishing, reviewed and rejected posts", () => {
    expect(redoBlocked({ status: "approved", published: false })).toBeNull();
    expect(redoBlocked({ status: "ready_for_approval", published: false })).toBeNull();
    expect(redoBlocked({ status: "needs_revision", published: false })).toBeNull();
    expect(redoBlocked({ status: "draft", published: false })).toBeNull();
    expect(redoBlocked({ status: "published", published: false })).toMatch(/published/);
    expect(redoBlocked({ status: "approved", published: true })).toMatch(/published/);
    expect(redoBlocked({ status: "approved", published: false, publishing: true })).toMatch(/being published/);
    expect(redoBlocked({ status: "in_review", published: false })).toMatch(/reviewed/);
    expect(redoBlocked({ status: "rejected", published: false })).toMatch(/Rejected posts/);
  });

  it("dates the newer rules as an ISO time, comparable with written times", () => {
    expect(NEW_CHATGPT_RULES_SINCE).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect("2026-11-27T10:00:00.000Z" < NEW_CHATGPT_RULES_SINCE).toBe(true);
    expect("2026-11-28T00:00:00.000Z" >= NEW_CHATGPT_RULES_SINCE).toBe(true);
  });
});
