import { describe, expect, it } from "vitest";
import { rulePlan } from "@/lib/media/visual-plan";

const fallback = (i: number) => `scene ${i}`;

describe("boards without AI", () => {
  it("turns a list the voice goes through into a steps board on its introduction", () => {
    const plan = rulePlan(
      [
        "Before you pay a job agent for Singapore, check these three things.",
        "Most scams start with a promise.",
        "Here are the three checks I use.",
        "One: treat any promise of a sure job as a red flag.",
        "Two: check work pass details on the official site.",
        "Three: ask for the employer name in writing.",
        "Save this and follow for more.",
      ],
      fallback,
    );
    expect(plan[0]).toEqual({ kind: "footage", query: "scene 0" });
    expect(plan[2]).toEqual({ kind: "board", board: { type: "steps", title: "Three checks", items: ["Treat any promise", "Check work pass details", "Ask for the employer name"] } });
    expect(plan[3].kind).toBe("footage");
  });

  it("draws a figure the voice states, never on the opening scene", () => {
    const plan = rulePlan(["90% of people skip this.", "A wrong payment can cost you S$1,500 in agent fees, and months of waiting.", "That is why I check."], fallback);
    expect(plan[0].kind).toBe("footage");
    expect(plan[1]).toEqual({ kind: "board", board: { type: "stat", value: "S$1,500", label: "in agent fees" } });
  });

  it("leaves scenes without lists or figures as footage", () => {
    expect(rulePlan(["Hello there.", "Living abroad is a trade-off."], fallback).every((v) => v.kind === "footage")).toBe(true);
  });
});
