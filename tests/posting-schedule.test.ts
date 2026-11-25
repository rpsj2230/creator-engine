import { describe, expect, it } from "vitest";
import { DEFAULT_WEEKDAY_TIMES, defaultSchedule, formatInZone, isPostingDay, isValidTimeZone, nextPostingDay, parseSchedule, parseTimes, slotFor, upcomingSlots, weekdayOf, zonedToUtc } from "@/lib/content/posting-schedule";

describe("time zones", () => {
  it("turns an India evening into the right moment", () => {
    // 8:00 pm in India is 2:30 pm UTC (India is 5 h 30 min ahead, all year).
    expect(zonedToUtc("2026-11-24", "20:00", "Asia/Kolkata").toISOString()).toBe("2026-11-24T14:30:00.000Z");
    expect(zonedToUtc("2026-06-10", "08:30", "Asia/Kolkata").toISOString()).toBe("2026-06-10T03:00:00.000Z");
  });
  it("handles a zone behind UTC, where the moment falls on the next UTC day", () => {
    expect(zonedToUtc("2026-01-15", "20:00", "America/New_York").toISOString()).toBe("2026-01-16T01:00:00.000Z");
  });
  it("follows daylight saving where a zone has it", () => {
    expect(zonedToUtc("2026-01-15", "09:00", "Europe/London").toISOString()).toBe("2026-01-15T09:00:00.000Z");
    expect(zonedToUtc("2026-07-15", "09:00", "Europe/London").toISOString()).toBe("2026-07-15T08:00:00.000Z");
  });
  it("knows a real zone from a made-up one", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("India/Time")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
  it("shows a moment in the audience's own time", () => {
    expect(formatInZone(new Date("2026-11-24T14:30:00Z"), "Asia/Kolkata")).toMatch(/Tue,? 24 Nov,? 8:00\s?pm/i);
  });
});

describe("parseTimes", () => {
  it("reads times the way people type them", () => {
    expect(parseTimes("20:00, 1 pm; 8.30am\n12am")).toEqual(["20:00", "13:00", "08:30", "00:00"]);
    expect(parseTimes("12 pm")).toEqual(["12:00"]);
  });
  it("drops anything that is not a time of day, and repeats", () => {
    expect(parseTimes("25:00, 9:75, evening, 20:00, 8pm, 13pm")).toEqual(["20:00"]);
    expect(parseTimes("")).toEqual([]);
  });
});

describe("parseSchedule", () => {
  it("uses the India defaults when nothing is stored", () => {
    const s = parseSchedule(null, "Asia/Kolkata");
    expect(s).toEqual(defaultSchedule("Asia/Kolkata"));
    expect(s.weekdayTimes[0]).toBe("20:00");
    expect(s.days).toHaveLength(7);
  });
  it("keeps the owner's choices and repairs anything malformed", () => {
    const s = parseSchedule({ timezone: "Asia/Singapore", days: [5, 1, 1, 9, "x"], weekdayTimes: ["7pm", "nonsense"], weekendTimes: [] }, "Asia/Kolkata");
    expect(s.timezone).toBe("Asia/Singapore");
    expect(s.days).toEqual([1, 5]);
    expect(s.weekdayTimes).toEqual(["19:00"]);
    expect(s.weekendTimes).toEqual(defaultSchedule("Asia/Kolkata").weekendTimes);
  });
  it("never ends with no days, no times or a bad zone", () => {
    const s = parseSchedule({ timezone: "Nowhere/Land", days: [], weekdayTimes: "20:00" }, "Asia/Kolkata");
    expect(s.timezone).toBe("Asia/Kolkata");
    expect(s.days).toHaveLength(7);
    expect(s.weekdayTimes).toEqual(DEFAULT_WEEKDAY_TIMES);
    expect(parseSchedule([], "bad zone").timezone).toBe("Asia/Kolkata");
  });
});

describe("choosing the moment for a post", () => {
  const india = defaultSchedule("Asia/Kolkata");
  it("knows the weekday of a date whatever the time zone", () => {
    expect(weekdayOf("2026-11-24")).toBe(2); // a Tuesday
    expect(weekdayOf("2026-11-28")).toBe(6); // a Saturday
  });
  it("gives a weekday's first post the evening slot, and a weekend's the late morning", () => {
    expect(slotFor(india, "2026-11-24")).toMatchObject({ time: "20:00" });
    expect(slotFor(india, "2026-11-24").at.toISOString()).toBe("2026-11-24T14:30:00.000Z");
    expect(slotFor(india, "2026-11-28")).toMatchObject({ time: "11:00" });
  });
  it("spreads several posts on one day across the slots, best first", () => {
    expect([0, 1, 2, 3].map((n) => slotFor(india, "2026-11-24", n).time)).toEqual(["20:00", "13:00", "08:30", "20:00"]);
  });
  it("moves to the next chosen day when a date is not a posting day", () => {
    const weekdaysOnly = { ...india, days: [1, 2, 3, 4, 5] };
    expect(isPostingDay(weekdaysOnly, "2026-11-28")).toBe(false);
    expect(nextPostingDay(weekdaysOnly, "2026-11-28")).toBe("2026-11-30"); // Saturday -> Monday
    expect(nextPostingDay(weekdaysOnly, "2026-11-24")).toBe("2026-11-24");
  });
});

describe("upcomingSlots", () => {
  it("lists the next posting moments, skipping days that are not chosen and times already past", () => {
    const schedule = { ...defaultSchedule("Asia/Kolkata"), days: [1, 2, 3, 4, 5] };
    // Friday 27 Nov 2026, 9 pm in India: today's 8 pm slot has gone, and the weekend is skipped.
    const from = new Date("2026-11-27T15:30:00Z");
    expect(upcomingSlots(schedule, 2, from).map((d) => d.toISOString())).toEqual(["2026-11-30T14:30:00.000Z", "2026-12-01T14:30:00.000Z"]);
  });
});

describe("an extra time on a day the owner chose", () => {
  it("goes 45 minutes after a usual time when all of that day's times are taken, never at night or twice", async () => {
    const { extraSlotOn, slotFor } = await import("@/lib/content/posting-schedule");
    const schedule = { timezone: "Asia/Singapore", days: [0, 1, 2, 3, 4, 5, 6], weekdayTimes: ["20:00", "13:00", "08:00"], weekendTimes: ["11:00", "20:00"] };
    const date = "2026-11-26"; // a Thursday
    const key = (d: Date) => d.toISOString().slice(0, 16);
    const usual = [0, 1, 2].map((i) => key(slotFor(schedule, date, i).at));
    const now = new Date("2026-11-25T16:00:00Z"); // 00:00 in Singapore on the 26th
    const first = extraSlotOn(schedule, date, new Set(usual), now);
    expect(first?.toISOString()).toBe("2026-11-26T12:45:00.000Z"); // 20:45 in Singapore (after the best time)
    const second = extraSlotOn(schedule, date, new Set([...usual, key(first as Date)]), now);
    expect(second?.toISOString()).toBe("2026-11-26T05:45:00.000Z"); // 13:45
    // Late in the day, only what is still ahead and not too late at night.
    const evening = new Date("2026-11-26T12:30:00Z"); // 20:30 there
    expect(extraSlotOn(schedule, date, new Set(usual), evening)?.toISOString()).toBe("2026-11-26T12:45:00.000Z");
    expect(extraSlotOn(schedule, date, new Set(usual), new Date("2026-11-26T15:00:00Z"))).toBeNull();
  });
});
