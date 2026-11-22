import { describe, expect, it } from "vitest";
import { formatTarget, isRetryable } from "@/lib/content/produce";
import { nextMonthWindow } from "@/lib/campaigns/strategy";

describe("nextMonthWindow", () => {
  it("covers the calendar month after today", () =>
    expect(nextMonthWindow("2026-11-22")).toEqual({ start: "2026-12-01", end: "2026-12-31" }));
  it("rolls over the year", () => expect(nextMonthWindow("2026-12-31")).toEqual({ start: "2027-01-01", end: "2027-01-31" }));
  it("handles a February with 28 days", () => expect(nextMonthWindow("2027-01-15")).toEqual({ start: "2027-02-01", end: "2027-02-28" }));
});

describe("isRetryable", () => {
  it("retries when free quota or a provider is unavailable", () => {
    expect(isRetryable("No strong model is available right now for Scriptwriter.")).toBe(true);
    expect(isRetryable("HTTP 429: too many requests")).toBe(true);
    expect(isRetryable("Request timed out")).toBe(true);
  });
  it("does not retry content problems", () => {
    expect(isRetryable("The scriptwriter's reply was not usable.")).toBe(false);
    expect(isRetryable("Could not generate a summary")).toBe(false);
  });
});

describe("formatTarget", () => {
  it("gives short videos a length and structure", () => expect(formatTarget("short_video")).toMatch(/110 to 160 words/));
  it("falls back to a general target for unknown formats", () => expect(formatTarget("other")).toMatch(/150 words/));
});
