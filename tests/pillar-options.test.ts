import { describe, expect, it } from "vitest";
import { pillarOptions } from "@/lib/pillar-options";

describe("pillar drop-down", () => {
  it("lists each sub-pillar under its own main pillar, whatever the saved order", () => {
    const pillars = [
      { id: "ai", name: "AI, agents and automation", parent_id: null, sort_order: 1 },
      { id: "sg", name: "Singapore lifestyle", parent_id: "nri", sort_order: 2 },
      { id: "tools", name: "AI tools", parent_id: "ai", sort_order: 3 },
      { id: "nri", name: "NRI life and Singapore", parent_id: null, sort_order: 4 },
      { id: "agents", name: "AI agents", parent_id: "ai", sort_order: 5 },
      { id: "careers", name: "Careers", parent_id: "nri", sort_order: 6 },
      { id: "lost", name: "Orphan", parent_id: "gone", sort_order: 0 },
    ];
    expect(pillarOptions(pillars).map(({ pillar, sub }) => `${sub ? "— " : ""}${pillar.name}`)).toEqual([
      "— Orphan",
      "AI, agents and automation",
      "— AI tools",
      "— AI agents",
      "NRI life and Singapore",
      "— Singapore lifestyle",
      "— Careers",
    ]);
  });
});
