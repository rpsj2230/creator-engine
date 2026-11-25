import { describe, expect, it } from "vitest";
import { parseSeasonalSetting, seasonalRule, upcomingEvents } from "@/lib/campaigns/seasonal";

describe("festivals and events in the monthly plan", () => {
  it("finds the events in the coming weeks, with exact dates or the months a moving festival falls in", () => {
    const names = upcomingEvents("2026-10-05", 75).map((e) => e.event.name);
    expect(names).toContain("Deepavali");
    expect(names).toContain("Navratri and Dussehra");
    expect(names).toContain("Year-end holidays");
    // 25 December is beyond 75 days from 5 October; National Day is long past.
    expect(names).not.toContain("Christmas");
    expect(names).not.toContain("Singapore National Day");
    const christmas = upcomingEvents("2026-12-01", 40).find((e) => e.event.name === "Christmas");
    expect(christmas?.when).toBe("2026-12-25");
    // Across the year end.
    expect(upcomingEvents("2026-12-20", 30).map((e) => e.event.name)).toContain("New Year's Day");
    const deepavali = upcomingEvents("2026-10-05", 75).find((e) => e.event.name === "Deepavali");
    expect(deepavali?.when).toMatch(/October 2026 or November 2026.*check this year's exact date/);
  });

  it("tells the planner when to post and to check moving dates", () => {
    const rule = seasonalRule("2026-10-05");
    expect(rule).toContain("3 to 10 days before each event");
    expect(rule).toContain("never guesses a date");
    expect(rule).toContain("Deepavali (both, big)");
  });

  it("is on unless the owner switched it off", () => {
    expect(parseSeasonalSetting(null).enabled).toBe(true);
    expect(parseSeasonalSetting({ enabled: false }).enabled).toBe(false);
  });
});
