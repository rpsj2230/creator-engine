import { describe, expect, it } from "vitest";
import { brandHashtag, colourName, fillMissing, suggestIdentity } from "@/lib/brand-kit/suggest";
import { EMPTY_IDENTITY, identityChecklist, parseIdentity, voiceBrief } from "@/lib/brand-kit/identity";
import { analyseLogo, planVariants, recolour, visibleBounds } from "@/lib/media/logo-pixels";
import { lintDraft } from "@/lib/content/lint";
import { LIBRARY } from "@/lib/content/library";

const facts = { brandName: "The NRI Techie", handle: "@thenritechie", pillars: ["AI & Automation", "NRI & Singapore Life"], background: "#04050c", accent: "#38bdf8", text: "#ffffff", year: 2026 };

describe("suggestIdentity", () => {
  const s = suggestIdentity(facts);
  it("writes the brand's voice from its own name, handle and pillars", () => {
    expect(s.mission).toBe("The NRI Techie makes AI and automation practical for everyday work, and shares honest, useful notes on life as an Indian professional abroad.");
    expect(s.audience).toMatch(/India/);
    expect(s.signOff).toBe("Follow @thenritechie for practical AI tips and honest notes on life abroad.");
    expect(s.brandHashtags).toEqual(["TheNRITechie", "NRILife", "IndiansAbroad", "AIForEveryone", "AutomationTips"]);
    expect(s.copyrightLine).toBe("© 2026 The NRI Techie. All rights reserved.");
    expect(s.toneWords.length).toBeGreaterThanOrEqual(4);
    expect(s.avoidWords).toContain("guru");
  });
  it("describes the look in the brand's own colours", () => {
    expect(s.imageStyle).toMatch(/Deep navy backgrounds with bright cyan highlights/);
    expect(s.imageStyle).toMatch(/India and Singapore/);
    expect(s.secondaryColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(s.secondaryColor).not.toBe(facts.background);
    expect(colourName("#04050c")).toBe("deep navy");
    expect(colourName("#38bdf8")).toBe("cyan");
    expect(colourName("#ffffff")).toBe("white");
    expect(colourName("#000000")).toBe("near-black");
    expect(colourName("#808080")).toBe("grey");
    expect(colourName("#16a34a")).toBe("green");
  });
  it("adapts to a brand with other pillars, or none", () => {
    const other = suggestIdentity({ ...facts, brandName: "Desk Notes", handle: null, pillars: ["Cooking"], background: "#ffffff", accent: "#e11d48", text: "#111827" });
    expect(other.mission).toMatch(/^Desk Notes shares clear, practical ideas on Cooking/);
    expect(other.signOff).toBe("Follow Desk Notes for more.");
    expect(other.brandHashtags).toEqual(["DeskNotes"]);
    expect(other.imageStyle).toMatch(/Light, airy backgrounds/);
    expect(other.disclaimer).toBe("");
    expect(suggestIdentity({ ...facts, pillars: [] }).mission.length).toBeGreaterThan(20);
  });
  it("survives being saved and read back unchanged", () => {
    expect(parseIdentity(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(voiceBrief(s)).toContain("Never use these words or phrases");
    expect(brandHashtag("the nri-techie 2")).toBe("TheNriTechie2");
  });
  it("does not make the brand's own ready-made posts fail its new word list", () => {
    // The suggested words to avoid must not appear in the library the brand relies on.
    for (const post of LIBRARY) {
      const r = lintDraft({ hook: post.hook, script: post.script, caption: post.caption, hashtags: post.hashtags, mediaIds: [] }, { format: post.format, language: post.language, hasSources: false, avoidWords: s.avoidWords });
      expect(r.issues.filter((i) => i.rule === "brand_avoid"), post.key).toEqual([]);
    }
  });
});

describe("fillMissing", () => {
  const suggestion = suggestIdentity(facts);
  it("fills an empty kit completely", () => {
    const { identity, filled } = fillMissing(EMPTY_IDENTITY, suggestion);
    expect(filled).toHaveLength(12);
    const checklist = identityChecklist(identity, { logo_asset_id: "l", watermark_asset_id: "w", tagline: "t", handle: "@h" });
    // Everything except the logo versions, which are made from the logo itself.
    expect(checklist.filter((c) => !c.done).map((c) => c.label)).toEqual(["Logo for dark and light backgrounds", "Icon"]);
  });
  it("never replaces what the owner wrote", () => {
    const mine = { ...EMPTY_IDENTITY, mission: "My own words.", avoidWords: ["cheap"], secondaryColor: "#123456" };
    const { identity, filled } = fillMissing(mine, suggestion);
    expect(identity.mission).toBe("My own words.");
    expect(identity.avoidWords).toEqual(["cheap"]);
    expect(identity.secondaryColor).toBe("#123456");
    expect(filled).not.toContain("what the brand is for");
    expect(filled).toContain("tone");
  });
  it("has nothing to do on a complete kit", () => {
    const full = fillMissing(EMPTY_IDENTITY, suggestion).identity;
    expect(fillMissing(full, suggestion).filled).toEqual([]);
  });
});

// A tiny 4x2 image: pixels given as [r, g, b, a].
const image = (pixels: [number, number, number, number][]) => new Uint8ClampedArray(pixels.flat());
const clear: [number, number, number, number] = [0, 0, 0, 0];

describe("the logo's pixels", () => {
  it("makes a white copy of a dark one-colour logo, and keeps it for light backgrounds", () => {
    const dark = image([clear, [10, 20, 40, 255], [12, 22, 42, 255], clear, clear, [10, 20, 40, 255], clear, clear]);
    const plan = planVariants(analyseLogo(dark));
    expect(plan).toMatchObject({ onDark: "make", onLight: "same", icon: "make" });
  });
  it("makes a dark copy of a light one-colour logo, and keeps it for dark backgrounds", () => {
    const light = image([clear, [250, 250, 250, 255], [245, 245, 245, 255], clear, clear, clear, clear, clear]);
    expect(planVariants(analyseLogo(light))).toMatchObject({ onDark: "same", onLight: "make" });
  });
  it("uses a logo with several colours as it is, rather than flattening away its detail", () => {
    const multi = image([[255, 0, 0, 255], [0, 0, 255, 255], [0, 200, 0, 255], [255, 220, 0, 255], clear, clear, clear, clear]);
    const plan = planVariants(analyseLogo(multi));
    expect(plan).toMatchObject({ onDark: "same", onLight: "same", icon: "make" });
    expect(plan.note).toMatch(/several colours/);
  });
  it("makes nothing from a logo on a solid background, and says why", () => {
    const solid = image(Array.from({ length: 8 }, () => [255, 255, 255, 255] as [number, number, number, number]));
    const plan = planVariants(analyseLogo(solid));
    expect(plan).toMatchObject({ onDark: "skip", onLight: "skip", icon: "skip" });
    expect(plan.note).toMatch(/transparent background/);
  });
  it("recolours the shape and leaves the see-through parts alone", () => {
    const out = recolour(image([clear, [10, 20, 40, 200]]), [255, 255, 255]);
    expect([...out]).toEqual([255, 255, 255, 0, 255, 255, 255, 200]);
  });
  it("finds the logo's edges for the square version", () => {
    const data = image([clear, clear, clear, clear, clear, [1, 1, 1, 255], [1, 1, 1, 255], clear]);
    expect(visibleBounds(data, 4, 2)).toEqual({ x: 1, y: 1, w: 2, h: 1 });
    expect(visibleBounds(image([clear, clear]), 2, 1)).toBeNull();
  });
});
