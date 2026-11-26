import { describe, expect, it } from "vitest";
import { guessPillar } from "@/lib/content/pillar-guess";

const pillars = [
  { id: "ai", name: "AI, agents and automation", parent_id: null },
  { id: "ai-tools", name: "AI tools", parent_id: "ai" },
  { id: "ai-agents", name: "AI agents", parent_id: "ai" },
  { id: "nri", name: "NRI life and Singapore", parent_id: null },
  { id: "nri-cost", name: "Singapore lifestyle and cost of living", parent_id: "nri" },
  { id: "nri-careers", name: "Careers and opportunities", parent_id: "nri" },
  { id: "nri-exp", name: "NRI experiences and challenges", parent_id: "nri" },
];

describe("a pillar from a post's own words", () => {
  it("puts an NRI post under NRI life (the collaborators of that pillar then join)", () => {
    const id = guessPillar({ title: "Five things to do in your first week abroad" }, pillars);
    expect(["nri", "nri-cost", "nri-careers", "nri-exp"]).toContain(id);
  });

  it("picks the sub-pillar whose name the post shares", () => {
    expect(guessPillar({ title: "Which IT careers are in demand in Singapore?", hashtags: ["jobs"] }, pillars)).toBe("nri-careers");
    expect(guessPillar({ title: "Three AI agents that save me an hour a day" }, pillars)).toBe("ai-agents");
  });

  it("leaves a post with no clear topic without a pillar", () => {
    expect(guessPillar({ title: "My honest year-end reflection" }, pillars)).toBeNull();
  });
});
