import { describe, expect, it } from "vitest";
import { hindiDue, hindiNote, isHindiPost, parseHindiPerWeek } from "@/lib/content/hindi-versions-core";
import { boardEvents } from "@/lib/media/boards";

const now = new Date("2026-11-25T10:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("Hindi versions", () => {
  it("makes 2 a week by default, evenly spaced", () => {
    expect(parseHindiPerWeek(null)).toBe(2);
    expect(parseHindiPerWeek({ perWeek: 0 })).toBe(0);
    expect(parseHindiPerWeek({ perWeek: 99 })).toBe(2);
    expect(hindiDue(2, [], now)).toBe(true);
    expect(hindiDue(2, [daysAgo(1)], now)).toBe(false);
    expect(hindiDue(2, [daysAgo(4)], now)).toBe(true);
    expect(hindiDue(2, [daysAgo(4), daysAgo(1)], now)).toBe(false);
    expect(hindiDue(0, [], now)).toBe(false);
  });

  it("asks for an adaptation in Devanagari that keeps the facts, from the English original", () => {
    const note = hindiNote({ title: "What is RAG", hook: "Your AI can read your notes", script: "RAG searches your notes first.", caption: "Save this." });
    expect(note).toContain("Devanagari");
    expect(note).toContain("add none");
    expect(note).toContain("RAG searches your notes first.");
    expect(note).toContain("एआई एजेंट");
  });

  it("knows a Hindi post by its language or its title", () => {
    expect(isHindiPost({ language: "Hindi", title: "x" })).toBe(true);
    expect(isHindiPost({ language: "English", title: "एआई एजेंट क्या है?" })).toBe(true);
    expect(isHindiPost({ language: "en", title: "What is RAG" })).toBe(false);
  });

  it("draws Hindi board text in the Hindi font", () => {
    const events = boardEvents({ type: "term", term: "वेक्टर डेटाबेस", meaning: "मतलब को नंबरों में रखता है" }, { start: 0, end: 5, frame: { width: 1080, height: 1920 }, theme: { accent: "#38bdf8", text: "#ffffff", font: "Inter", hindiFont: "Noto Sans Devanagari" } });
    const hindi = events.filter((e) => /[ऀ-ॿ]/.test(e.slice(e.lastIndexOf("}") + 1)));
    expect(hindi.length).toBe(2);
    for (const e of hindi) {
      expect(e).toContain("\\fnNoto Sans Devanagari");
      expect(e).not.toContain("\\fnAnton");
    }
  });
});
