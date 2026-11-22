import { describe, expect, it } from "vitest";
import { defaultWindow, spreadDates } from "@/lib/campaigns/schedule";

describe("spreadDates", () => {
  it("places one post on the start date", () => expect(spreadDates("2027-01-01", "2027-01-31", 1)).toEqual(["2027-01-01"]));
  it("spreads posts from the first day to the last, inclusive", () => {
    const dates = spreadDates("2027-01-01", "2027-01-31", 5);
    expect(dates[0]).toBe("2027-01-01");
    expect(dates[4]).toBe("2027-01-31");
    expect(dates).toEqual([...dates].sort());
  });
  it("keeps every post on the same day when the window is one day", () =>
    expect(spreadDates("2027-03-10", "2027-03-10", 3)).toEqual(["2027-03-10", "2027-03-10", "2027-03-10"]));
  it("returns nothing for zero posts", () => expect(spreadDates("2027-01-01", "2027-01-31", 0)).toEqual([]));
});

describe("defaultWindow", () => {
  it("uses the campaign's own dates when given", () =>
    expect(defaultWindow(new Date("2026-12-01T00:00:00Z"), "2027-01-05", "2027-02-05")).toEqual({ start: "2027-01-05", end: "2027-02-05" }));
  it("runs 30 days from today when no dates are set", () =>
    expect(defaultWindow(new Date("2026-12-01T00:00:00Z"), null, null)).toEqual({ start: "2026-12-01", end: "2026-12-30" }));
});
