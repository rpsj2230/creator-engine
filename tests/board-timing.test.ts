import { describe, expect, it } from "vitest";
import { spanListBoards, startsPoint, writeSeconds, writeTimes } from "@/lib/media/board-timing";
import { whiteboardEvents, whiteboardTheme } from "@/lib/media/whiteboard";
import type { Board } from "@/lib/media/visual-plan";

const overlaps = (times: [number, number][]) => times.some(([a], i) => i > 0 && a < times[i - 1][1]);

describe("board writing timing", () => {
  it("writes one part at a time, at a readable pace, finished before the scene ends", () => {
    const times = writeTimes([14, 30, 22, 40], 10, 22);
    expect(overlaps(times)).toBe(false);
    expect(times[3][1]).toBeLessThanOrEqual(22 - 0.5);
    // A 30-character line takes about two seconds, not under one.
    expect(times[1][1] - times[1][0]).toBeGreaterThanOrEqual(writeSeconds(30) - 0.01);
  });

  it("still never writes two lines at once when the scene is short", () => {
    const times = writeTimes([30, 30, 30, 30, 30], 0, 4);
    expect(overlaps(times)).toBe(false);
    expect(times[4][1]).toBeLessThanOrEqual(4);
  });

  it("waits for the voice: a point starts when it is said", () => {
    const times = writeTimes([12, 20, 20], 5, 25, { cues: [0, 6, 12] });
    expect(times[1][0]).toBeCloseTo(11, 5);
    expect(times[2][0]).toBeCloseTo(17, 5);
    expect(overlaps(times)).toBe(false);
  });

  it("recognises where the voice starts a point", () => {
    expect(startsPoint("One: treat any promise of a sure job as a red flag.", 1, "Spot red flags")).toBe(true);
    expect(startsPoint("Second, check the work pass yourself.", 2, "Check official site")).toBe(true);
    expect(startsPoint("Step 3: get it in writing.", 3, "Get it in writing")).toBe(true);
    expect(startsPoint("A wrong payment can cost you months.", 2, "Check official site")).toBe(false);
  });
});

describe("a list board stays through its points", () => {
  const board: Board = { type: "steps", title: "Before you pay anyone", items: ["Spot red flags", "Check official site", "Get it in writing"] };
  const scenes = [
    { seconds: 3, narration: "Before you pay a job agent for Singapore, check these three things.", visual: { kind: "footage", query: "office" } },
    { seconds: 2.5, narration: "Let me take you through it step by step.", visual: { kind: "board", board } },
    { seconds: 4, narration: "One: treat any promise of a sure job or visa as a red flag.", visual: { kind: "footage", query: "phone" } },
    { seconds: 4.5, narration: "Two: check work pass details yourself on the official website.", visual: { kind: "footage", query: "laptop" } },
    { seconds: 5, narration: "Three: ask for the employer name and fees in writing.", visual: { kind: "footage", query: "contract" } },
    { seconds: 3, narration: "Save this and follow for more.", visual: { kind: "footage", query: "city" } },
  ];

  it("joins the board's scene with the sentences of its points, and knows when each is said", () => {
    const { scenes: out, cues } = spanListBoards(scenes);
    expect(out).toHaveLength(3);
    expect(out[1].seconds).toBe(16);
    expect(out[1].visual?.kind).toBe("board");
    expect(cues.get(1)).toEqual([2.5, 6.5, 11]);
    expect(out[2].narration).toBe("Save this and follow for more.");
  });

  it("does not join past another board or the owner's own media", () => {
    const withMedia = scenes.map((s, i) => (i === 3 ? { ...s, mediaAssetId: "own" } : s));
    const { scenes: out } = spanListBoards(withMedia);
    expect(out).toHaveLength(scenes.length);
  });

  it("draws the whiteboard points one by one as they are said", () => {
    const { cues } = spanListBoards(scenes);
    const events = whiteboardEvents(board, { start: 5.5, end: 21.5, theme: whiteboardTheme({ accent: "#1E88E5" }), cues: cues.get(1) });
    // The pens (layer 4 bodies) are never on screen at the same time.
    const pens = events.filter((e) => e.startsWith("Dialogue: 4,")).map((e) => e.split(",").slice(1, 3));
    const secs = (t: string) => { const [h, m, s] = t.split(":"); return Number(h) * 3600 + Number(m) * 60 + Number(s); };
    const spans = pens.map(([a, b]) => [secs(a), secs(b)] as [number, number]).sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThanOrEqual(spans[i - 1][1] - 0.011);
    // Point 2 is not written before the voice reaches it (5.5 + 6.5 = 12 s).
    const second = events.find((e) => e.includes("}Check official site"))!;
    const t0ms = Number(/\\t\((\d+),/.exec(second)![1]);
    expect(5.5 + t0ms / 1000).toBeGreaterThanOrEqual(12 - 0.01);
  });
});
