import { describe, expect, it } from "vitest";
import { BATCH_SIZE, daysLeftInMonth, MAX_WAIT_HOURS, shouldStart, URGENT_HOURS } from "@/lib/render-pacing-core";

const now = new Date("2026-12-10T06:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();
const plenty = { usedMonth: 200, budget: 1000, usedToday: 5, daysLeft: daysLeftInMonth(now) };

describe("pacing the video maker", () => {
  it("starts nothing when nothing waits", () => {
    expect(shouldStart([], plenty, now).start).toBe(false);
  });

  it("starts at once for a post due soon, even with the month's minutes used", () => {
    const due = [{ due: inHours(URGENT_HOURS - 1), since: hoursAgo(0.1) }];
    expect(shouldStart(due, plenty, now)).toMatchObject({ start: true, urgent: true });
    expect(shouldStart(due, { ...plenty, usedMonth: 1000 }, now).start).toBe(true);
  });

  it("collects a few, then makes them together", () => {
    const one = [{ due: inHours(100), since: hoursAgo(0.5) }];
    const waiting = shouldStart(one, plenty, now);
    expect(waiting.start).toBe(false);
    expect(waiting.reason).toContain("made together");
    const batch = Array.from({ length: BATCH_SIZE }, () => ({ due: inHours(100), since: hoursAgo(0.5) }));
    expect(shouldStart(batch, plenty, now).start).toBe(true);
  });

  it("never lets one wait longer than the limit", () => {
    expect(shouldStart([{ due: null, since: hoursAgo(MAX_WAIT_HOURS + 0.1) }], plenty, now).start).toBe(true);
  });

  it("keeps to an even daily share of the month's minutes, except for posts due soon", () => {
    const batch = Array.from({ length: BATCH_SIZE }, () => ({ due: inHours(100), since: hoursAgo(5) }));
    // 800 left over 22 days is about 36 a day: 40 used today means wait.
    const busy = shouldStart(batch, { ...plenty, usedToday: 40 }, now);
    expect(busy.start).toBe(false);
    expect(busy.reason).toContain("today's share");
    expect(shouldStart(batch, { ...plenty, usedMonth: 1000 }, now).start).toBe(false);
  });

  it("counts the days left in the month", () => {
    expect(daysLeftInMonth(new Date("2026-12-31T23:00:00Z"))).toBe(1);
    expect(daysLeftInMonth(new Date("2026-12-01T00:00:00Z"))).toBe(31);
  });
});

describe("a public repository (free GitHub minutes)", () => {
  it("makes anything waiting at once, whatever the month's minutes", async () => {
    const { shouldStart } = await import("@/lib/render-pacing-core");
    const now = new Date("2026-11-30T08:00:00Z");
    const one = [{ due: "2026-12-20T00:00:00Z", since: "2026-11-30T07:59:00Z" }];
    const spent = { usedMonth: 5000, budget: 1000, usedToday: 900, daysLeft: 1 };
    expect(shouldStart(one, spent, now).start).toBe(false);
    expect(shouldStart(one, spent, now, { freeMinutes: true })).toMatchObject({ start: true });
    expect(shouldStart([], null, now, { freeMinutes: true }).start).toBe(false);
  });
});
