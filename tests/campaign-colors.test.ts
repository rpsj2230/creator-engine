import { describe, expect, it } from "vitest";
import { assignDistinctColors, CAMPAIGN_PALETTE, campaignColor, distinctColor } from "@/lib/campaigns/types";

describe("campaign colours", () => {
  it("are all different while there are fewer than twelve campaigns", () => {
    const list = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, color: null }));
    const colors = [...assignDistinctColors(list).values()];
    expect(new Set(colors).size).toBe(12);
    expect(colors.every((c) => CAMPAIGN_PALETTE.includes(c))).toBe(true);
  });

  it("keep a colour the owner chose, and replace a repeated one", () => {
    const colors = assignDistinctColors([
      { id: "a", color: "#123456" },
      { id: "b", color: "#123456" },
      { id: "c", color: null },
    ]);
    expect(colors.get("a")).toBe("#123456");
    expect(colors.get("b")).not.toBe("#123456");
    expect(colors.get("c")).not.toBe(colors.get("b"));
  });

  it("give a new campaign one no running campaign has", () => {
    expect(distinctColor([])).toBe(CAMPAIGN_PALETTE[0]);
    expect(distinctColor([CAMPAIGN_PALETTE[0], CAMPAIGN_PALETTE[1]])).toBe(CAMPAIGN_PALETTE[2]);
    // All taken once: the first is used again.
    expect(distinctColor([...CAMPAIGN_PALETTE])).toBe(CAMPAIGN_PALETTE[0]);
  });

  it("use the stored colour when there is one", () => {
    expect(campaignColor({ id: "x", color: "#abcdef" })).toBe("#abcdef");
  });
});
