import { describe, expect, it } from "vitest";
import { contrast, COVERS, COVER_STYLES, coverScale, coverSpec, coverStamp, coverStyle, coversToKeep, coverText, coverTheme, EMPTY_COVER_SETTINGS, fitFont, isCoverKey, keptCoversCurrent, luminance, mix, parseCoverSettings, parseKeptCovers, shouldSetAvatar, textWidthEm, topicLabel, topicLines } from "@/lib/brand-kit/covers";

describe("the cover sizes", () => {
  it("cover every channel, at the size each asks for", () => {
    expect(COVERS.map((c) => c.key)).toEqual(["youtube", "facebook", "x", "linkedin", "profile", "highlight", "google", "meta"]);
    expect(coverSpec("youtube")).toMatchObject({ width: 2560, height: 1440 });
    expect(coverSpec("facebook")).toMatchObject({ width: 1640, height: 624 });
    expect(coverSpec("x")).toMatchObject({ width: 1500, height: 500 });
    expect(coverSpec("linkedin")).toMatchObject({ width: 1584, height: 396 });
    expect(coverSpec("google")).toMatchObject({ width: 120, height: 120 });
    expect(coverSpec("meta")).toMatchObject({ width: 1024, height: 1024, layout: "mark" });
    expect(isCoverKey("youtube")).toBe(true);
    expect(isCoverKey("tiktok")).toBe(false);
  });

  it("keep the words inside the image, in the part every device shows", () => {
    for (const cover of COVERS) {
      expect(cover.safe.x, cover.key).toBeGreaterThanOrEqual(0);
      expect(cover.safe.y, cover.key).toBeGreaterThanOrEqual(0);
      expect(cover.safe.x + cover.safe.w, cover.key).toBeLessThanOrEqual(cover.width);
      expect(cover.safe.y + cover.safe.h, cover.key).toBeLessThanOrEqual(cover.height);
      expect(cover.where.length, cover.key).toBeGreaterThan(20);
    }
    // YouTube shows phones only the middle 1546 by 423.
    const youtube = coverSpec("youtube");
    expect(youtube.safe.w).toBe(1546);
    expect(Math.abs(youtube.safe.x * 2 + youtube.safe.w - youtube.width)).toBeLessThanOrEqual(1);
    // On X and LinkedIn the profile picture covers the bottom-left, so the words start to its right.
    expect(coverSpec("x").safe.x).toBeGreaterThan(300);
    expect(coverSpec("linkedin").safe.x).toBeGreaterThan(400);
  });

  it("scale the design to each cover's own room", () => {
    expect(coverScale(coverSpec("youtube"))).toBe(1);
    expect(coverScale(coverSpec("facebook"))).toBeLessThan(1);
    expect(coverScale(coverSpec("linkedin"))).toBeGreaterThan(0.5);
  });
});

describe("the designs' colours", () => {
  const kit = { background: "#0b1220", accent: "#38bdf8", text: "#ffffff", secondary: null };

  it("offer three designs and fall back to the first", () => {
    expect(COVER_STYLES.map((s) => s.key)).toEqual(["midnight", "bold", "paper"]);
    expect(coverStyle("paper")).toBe("paper");
    expect(coverStyle("neon")).toBe("midnight");
  });

  it("always give the words enough contrast to be read", () => {
    for (const style of COVER_STYLES.map((s) => s.key)) {
      for (const colours of [kit, { background: "#ffffff", accent: "#fde047", text: "#000000", secondary: null }, { background: null, accent: null, text: null, secondary: null }, { background: "#111111", accent: "#1e3a8a", text: "#222222", secondary: "#0f172a" }]) {
        const theme = coverTheme(style, colours);
        expect(contrast(theme.text, theme.bg), `${style} text on ${theme.bg}`).toBeGreaterThanOrEqual(4.5);
        // The logo's disc is dark whatever the design, so a light logo shows.
        expect(luminance(theme.disc), `${style} disc`).toBeLessThan(0.2);
      }
    }
  });

  it("use the brand's own colours", () => {
    expect(coverTheme("midnight", kit).bg).toBe("#0b1220");
    expect(coverTheme("bold", kit).bg).toBe("#38bdf8");
    expect(coverTheme("paper", kit).text).toBe("#0b1220");
  });

  it("mixes colours part of the way", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#102030", "#102030", 0.3)).toBe("#102030");
  });
});

describe("the words on the covers", () => {
  it("come from the Brand Kit until the owner writes their own", () => {
    const text = coverText(EMPTY_COVER_SETTINGS, { name: "The NRI Techie", tagline: "Practical AI for a life abroad.", handle: "thenritechie", pillars: ["AI and automation for busy professionals", "NRI life: money, family and home", "Career"] });
    expect(text).toMatchObject({ name: "The NRI Techie", line: "Practical AI for a life abroad.", handle: "@thenritechie" });
    expect(text.topics).toEqual(["AI and automation", "NRI life", "Career"]);
    const own = coverText({ style: "bold", line: "My line", topics: ["One", "Two"], note: "Weekly" }, { name: "B", tagline: "T", handle: "@b", pillars: ["X"] });
    expect(own).toMatchObject({ line: "My line", topics: ["One", "Two"], note: "Weekly", handle: "@b" });
  });

  it("shortens a long pillar name to a label at a natural break", () => {
    expect(topicLabel("AI and automation for busy professionals")).toBe("AI and automation");
    expect(topicLabel("NRI life: money, family and home")).toBe("NRI life");
    expect(topicLabel("Career")).toBe("Career");
    expect(topicLabel("Supercalifragilisticexpialidocious topics").length).toBeLessThanOrEqual(22);
    // A name that is already short is kept whole, not cut at its comma.
    expect(topicLabel("AI, agents and automation")).toBe("AI, agents and automation");
    expect(topicLabel("Money, taxes and remittances for families abroad")).toBe("Money, taxes");
  });

  it("keeps what is stored tidy", () => {
    expect(parseCoverSettings(null)).toEqual(EMPTY_COVER_SETTINGS);
    const parsed = parseCoverSettings({ style: "neon", line: "  A\nline  ", topics: ["One", "", "x".repeat(60), "Three", "Four"], note: 5 });
    expect(parsed.style).toBe("midnight");
    expect(parsed.line).toBe("A line");
    expect(parsed.topics.length).toBe(3);
    expect(parsed.topics[1].length).toBe(26);
    expect(parsed.note).toBe("5");
  });

  it("sets a topic on one or two short lines for a highlight cover", () => {
    expect(topicLines("AI and automation")).toEqual(["AI and", "automation"]);
    expect(topicLines("Life abroad")).toEqual(["Life abroad"]);
    expect(topicLines("Money habits")).toEqual(["Money", "habits"]);
    expect(topicLines("AI")).toEqual(["AI"]);
    expect(topicLines("AI, agents and automation")).toEqual(["AI, agents", "automation"]);
    expect(topicLines("NRI life and Singapore")).toEqual(["NRI life", "Singapore"]);
    expect(topicLines("Career growth and interviews abroad").length).toBe(2);
    expect(topicLines("")).toEqual([]);
  });

  it("draws a long name smaller so that it fits", () => {
    expect(fitFont("The NRI Techie", 112, 1182)).toBe(112);
    const long = "A very long brand name that goes on";
    const size = fitFont(long, 112, 1182);
    expect(size).toBeLessThan(112);
    expect(textWidthEm(long) * size).toBeLessThanOrEqual(1182);
    expect(fitFont("x".repeat(200), 112, 500)).toBe(56);
  });
});

describe("covers kept in the Brand Kit", () => {
  const colors = { background: "#0b1220", accent: "#38bdf8", text: "#ffffff", secondary: null };
  const text = { name: "The NRI Techie", line: "A line", topics: ["One", "Two"], handle: "@x", note: "" };
  const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

  it("are out of date as soon as anything they are drawn from changes", () => {
    const stamp = coverStamp("midnight", text, colors, ID(1));
    const kept = { at: "2026-11-24T12:00:00Z", stamp, style: "midnight" as const, files: { youtube: ID(2) } };
    expect(keptCoversCurrent(kept, stamp)).toBe(true);
    expect(keptCoversCurrent(kept, coverStamp("bold", text, colors, ID(1)))).toBe(false);
    expect(keptCoversCurrent(kept, coverStamp("midnight", { ...text, line: "Another line" }, colors, ID(1)))).toBe(false);
    expect(keptCoversCurrent(kept, coverStamp("midnight", text, { ...colors, accent: "#ff0000" }, ID(1)))).toBe(false);
    expect(keptCoversCurrent(kept, coverStamp("midnight", text, colors, ID(3)))).toBe(false);
    expect(keptCoversCurrent(null, stamp)).toBe(false);
  });

  it("never replace a profile picture the owner chose", () => {
    const kept = { at: "x", stamp: "s", style: "midnight" as const, files: { profile: ID(5), youtube: ID(6) } };
    expect(shouldSetAvatar(null, null)).toBe(true);
    expect(shouldSetAvatar("", kept)).toBe(true);
    // A picture this page put there before may be replaced by the new one.
    expect(shouldSetAvatar(ID(5), kept)).toBe(true);
    // The owner's own photo is left alone.
    expect(shouldSetAvatar(ID(9), kept)).toBe(false);
    expect(shouldSetAvatar(ID(9), null)).toBe(false);
  });

  it("keep every cover, and a highlight cover for each topic", () => {
    const list = coversToKeep(["AI", "NRI life", "Singapore", "A fourth"]);
    expect(list.map((item) => item.key)).toEqual(["youtube", "facebook", "x", "linkedin", "profile", "highlight", "google", "meta", "highlight-1", "highlight-2", "highlight-3"]);
    expect(new Set(list.map((item) => item.file)).size).toBe(list.length);
    expect(coversToKeep([]).length).toBe(8);
  });

  it("read back only well-formed records", () => {
    expect(parseKeptCovers(null)).toBeNull();
    expect(parseKeptCovers({ at: "x", stamp: "s", files: {} })).toBeNull();
    const parsed = parseKeptCovers({ at: "2026-11-24T12:00:00Z", stamp: "s", style: "neon", files: { youtube: ID(1), "../x": ID(2), profile: "not-an-id" } });
    expect(parsed).toEqual({ at: "2026-11-24T12:00:00Z", stamp: "s", style: "midnight", files: { youtube: ID(1) } });
  });
});
