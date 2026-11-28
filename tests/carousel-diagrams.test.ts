import { describe, expect, it } from "vitest";
import { DIAGRAM_TOP, flowDiagram, flowOf, parseSlides, placeBlock, slideAss, SLIDE_SAFE } from "@/lib/media/slides";
import { spokenScript } from "@/lib/media/scenes";
import { formatTarget } from "@/lib/content/produce";
import { eventsBetween, festivalWindow, seasonalRule, type PlanEvent } from "@/lib/campaigns/seasonal";
import { planPrompt } from "@/lib/content/plan-core";

const theme = { background: "#0f172a", secondary: null, accent: "#38bdf8", text: "#ffffff", font: "Inter", label: "AI", handle: "@channel", tagline: "Follow for more", language: "English" };

describe("carousel slides draw their flows", () => {
  it("finds a flow written with arrows (3 to 6 short steps) and keeps the slide's other words", () => {
    expect(flowOf("The whole flow\nLoad → Clean → Chunk → Embed → Store\nTip: re-run it.")).toEqual({ flow: ["Load", "Clean", "Chunk", "Embed", "Store"], rest: "The whole flow\nTip: re-run it." });
    expect(flowOf("Question -> Search -> Answer")?.flow).toEqual(["Question", "Search", "Answer"]);
    expect(flowOf("Before → after")).toBeNull();
    expect(flowOf("A → B → C → D → E → F → G")).toBeNull();
    expect(flowOf("Plain words without any arrows at all")).toBeNull();
  });

  it("makes such a slide a diagram slide (never the cover), with a heading when it has only the flow", () => {
    const slides = parseSlides("carousel", "Hook", "RAG in plain words\n---\nLoad → Clean → Chunk\n---\nWhy it matters\n---\nSave this.");
    expect(slides.map((s) => s.role)).toEqual(["cover", "diagram", "point", "closing"]);
    expect(slides[1].heading).toBe("Step by step");
    expect(slides[1].flow).toEqual(["Load", "Clean", "Chunk"]);
    expect(parseSlides("carousel", "Hook", "A → B → C\n---\nTwo\n---\nThree")[0].role).toBe("cover");
  });

  it("keeps a diagram slide's words at the top and draws the boxes below", () => {
    const place = placeBlock({ x1: 96, x2: 700, y1: 210, y2: 330 }, 200, "diagram");
    expect(place.fits).toBe(true);
    expect(place.barY).toBe(SLIDE_SAFE.top);
    expect(placeBlock({ x1: 96, x2: 700, y1: 210, y2: 900 }, 200, "diagram").fits).toBe(false);
    const [slide] = parseSlides("carousel", "Hook", "Cover\n---\nThe flow\nLoad → Clean → Chunk → Embed\n---\nEnd").filter((s) => s.role === "diagram");
    const measured = slideAss(slide, theme, { scale: 1, top: 200, measure: true });
    const drawn = slideAss(slide, theme, { scale: 1, top: 274 });
    expect(measured).not.toContain("Embed");
    for (const step of ["Load", "Clean", "Chunk", "Embed"]) expect(drawn).toContain(step);
    const events = flowDiagram(["Load", "Clean", "Chunk", "Embed", "Store", "Search"], theme);
    const ys = events.map((e) => [...e.matchAll(/ (\d+) (\d+)/g)].map((m) => Number(m[2]))).flat();
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(DIAGRAM_TOP);
    expect(Math.max(...ys)).toBeLessThanOrEqual(1130);
  });

  it("reads a flow aloud as steps, and tells writers how to get a diagram", () => {
    expect(spokenScript("The flow\nLoad → Clean → Chunk\n---\nSave this")).toBe("The flow. Load, then Clean, then Chunk. Save this.");
    expect(formatTarget("carousel")).toContain("drawn as a diagram");
  });
});

describe("festivals follow the dates being planned", () => {
  const events: PlanEvent[] = [
    { name: "Deepavali", when: "2026-11-08", where: "both", big: true, angles: "a" },
    { name: "Christmas", when: "2026-12-25", where: "Singapore", big: true, angles: "b" },
    { name: "New Year's Day", when: "2027-01-01", where: "both", big: true, angles: "c" },
    { name: "Pongal", when: "2027-01-14", where: "both", big: false, angles: "d" },
    { name: "Year-end holidays", when: "in December 2026 (check this year's exact date)", where: "Singapore", big: false, angles: "e" },
    { name: "Thaipusam", when: "in January 2027 or February 2027 (check this year's exact date)", where: "Singapore", big: false, angles: "f" },
  ];

  it("keeps the events in the plan's dates and its lead-up days, and none from other months", () => {
    expect(festivalWindow("2026-12-01", "2026-12-31")).toEqual({ from: "2026-12-01", days: 40 });
    expect(eventsBetween(events, "2026-12-01", "2026-12-31").map((e) => e.name)).toEqual(["Christmas", "New Year's Day", "Year-end holidays", "Thaipusam"]);
    expect(eventsBetween(events, "2027-01-10", "2027-01-20").map((e) => e.name)).toEqual(["Pongal", "Thaipusam"]);
  });

  it("names the month being planned in the rule", () => {
    const rule = seasonalRule("2026-12-01", 40, eventsBetween(events, "2026-12-01", "2026-12-31"), { from: "2026-12-01", to: "2026-12-31" });
    expect(rule).toContain("(December 2026)");
    expect(rule).toContain("do not plan festivals outside these dates");
    expect(rule).toContain("Christmas");
    expect(rule).not.toContain("Deepavali");
  });

  it("gives a ChatGPT campaign's topics prompt the festivals in its own dates", () => {
    const base = { context: "Brand", pillars: ["AI"], recent: [], name: "Year-end", brief: "", count: 6, events };
    const dec = planPrompt({ ...base, from: "2026-12-10", to: "2026-12-31" });
    expect(dec).toContain("Christmas");
    expect(dec).not.toContain("Deepavali");
    expect(planPrompt({ ...base, from: "2026-11-01", to: "2026-11-20" })).toContain("Deepavali");
    expect(planPrompt({ ...base, from: "2026-11-01", to: "2026-11-20", events: [] })).not.toContain("FESTIVALS");
  });
});
