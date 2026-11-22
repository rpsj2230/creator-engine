import { describe, expect, it } from "vitest";
import { parseDraft } from "@/lib/content/produce";

describe("parseDraft", () => {
  it("reads the writer's media ids and drops anything that is not a string", () => {
    const draft = parseDraft(JSON.stringify({ hook: "h", script: "s", caption: "c", hashtags: ["ai"], media: ["id-1", 7, "id-2"] }));
    expect(draft?.mediaIds).toEqual(["id-1", "id-2"]);
  });
  it("treats a missing media list as no media", () => {
    expect(parseDraft(JSON.stringify({ hook: "h", script: "s", caption: "c", hashtags: [] }))?.mediaIds).toEqual([]);
  });
  it("refuses a reply with no script", () => expect(parseDraft(JSON.stringify({ hook: "h" }))).toBeNull());
});
