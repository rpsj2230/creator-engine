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

describe("search phrases written with the script", () => {
  it("gives each scene the phrase that shares its words, each phrase as few times as possible", async () => {
    const { phrasePlan } = await import("@/lib/media/visual-plan");
    const plan = phrasePlan(
      ["A wrong payment can hurt.", "I take the MRT to work every day.", "My parents call every Sunday.", "Then I plan the week.", "That is all."],
      ["singapore mrt train crowd", "indian family video call", "writing to do list", "hawker centre lunch"],
      (i) => `fallback ${i}`,
    );
    const q = plan.map((v) => (v.kind === "footage" ? v.query : "board"));
    expect(q[1]).toBe("singapore mrt train crowd");
    expect(q[2]).toBe("indian family video call");
    // Every phrase is used before any is used twice (four phrases, five scenes).
    expect(new Set(q).size).toBe(4);
  });

  it("finds specific stock-video subjects in a sentence, in the order they are said", async () => {
    const { footageQueries } = await import("@/lib/media/stock");
    expect(footageQueries("I took the MRT to the hawker centre for lunch.", 0).slice(0, 2)).toEqual(["singapore mrt train", "commuters subway train"]);
    expect(footageQueries("Sending money home to my parents every month.", 0)[0]).toBe("sending money phone app");
    expect(footageQueries("Nothing specific here.", 0)[0]).toBe("working laptop");
  });
});

describe("ChatGPT replies carry search phrases", () => {
  it("reads the visuals of each post", async () => {
    const { parseAnswers } = await import("@/lib/content/batch-core");
    const [a] = parseAnswers('[{"id": "P-ABCDEF", "hook": "Hi.", "script": "Hi there.", "caption": "", "hashtags": [], "visuals": ["singapore mrt train", "  x ", "indian family video call"]}]');
    expect(a.visuals).toEqual(["singapore mrt train", "indian family video call"]);
  });
});
