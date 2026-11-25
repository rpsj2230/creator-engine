import { describe, expect, it } from "vitest";
import { mergedTags, mergePrompt, parseMergeReply } from "@/lib/knowledge/merge-core";
import { parseVectorMode, toPgVector, VECTOR_AUTO_AT, vectorsActive } from "@/lib/knowledge/vectors-core";
import { afterWordsChanged, recordedOn, TAGGED_MARK } from "@/lib/knowledge/topics";

const fact = (id: string, title: string, body: string, created_at: string, tags: string[] = []) => ({ id, title, body, tags, created_at });

describe("merging facts that say the same thing", () => {
  const facts = [
    fact("a", "The city you moved from", "Pune", "2026-11-20T00:00:00Z", ["topic:move"]),
    fact("b", "Which city in India did you move from, and when?", "Pune, in mid-2019", "2026-11-24T00:00:00Z", ["topic:move", "core"]),
    fact("c", "Your commute", "MRT", "2026-11-24T00:00:00Z", ["topic:commute"]),
  ];
  it("keeps the newest fact of each group and removes the others", () => {
    const groups = parseMergeReply('{"groups": [{"items": [1, 2], "title": "Home city and move", "body": "I moved from Pune in mid-2019."}, {"items": [3], "title": "x", "body": "y"}]}', facts);
    expect(groups).toEqual([{ keep: "b", remove: ["a"], title: "Home city and move", body: "I moved from Pune in mid-2019." }]);
    expect(mergePrompt(facts)).toContain("1. The city you moved from: Pune");
  });
  it("keeps every tag of the group, to be tagged again", () => {
    expect(mergedTags([["topic:move", TAGGED_MARK], ["core", "topic:move"]], TAGGED_MARK)).toEqual(["topic:move", "core"]);
  });
});

describe("the recorded date of a fact", () => {
  it("is the owner's last change, not the app's tagging", () => {
    expect(recordedOn({ tags: ["recorded:2027-03-02"], created_at: "2026-01-01T00:00:00Z" })).toBe("2027-03-02");
    expect(recordedOn({ tags: [], created_at: "2026-01-01T09:00:00Z" })).toBe("2026-01-01");
    expect(afterWordsChanged(["topic:food", TAGGED_MARK, "recorded:2026-01-01"], ["time-sensitive"], new Date("2027-05-01T00:00:00Z"))).toEqual(["topic:food", "time-sensitive", "recorded:2027-05-01"]);
  });
});

describe("meaning search", () => {
  it("is automatic by default and switches on at 2,000 facts", () => {
    expect(parseVectorMode(null)).toBe("auto");
    expect(parseVectorMode({ mode: "on" })).toBe("on");
    expect(vectorsActive("auto", VECTOR_AUTO_AT - 1)).toBe(false);
    expect(vectorsActive("auto", VECTOR_AUTO_AT)).toBe(true);
    expect(vectorsActive("on", 10)).toBe(true);
    expect(vectorsActive("off", 1_000_000)).toBe(false);
  });
  it("writes a vector as Postgres takes it", () => {
    expect(toPgVector([0.1234567, -1, Number.NaN])).toBe("[0.123457,-1,0]");
  });
});
