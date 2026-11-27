import { describe, expect, it } from "vitest";
import { billed, minutesBudget, minutesLevel, monthMinutes, projectedMinutes } from "@/lib/github-minutes-core";

describe("GitHub minutes", () => {
  it("bills each run rounded up to the whole minute, at least one", () => {
    expect(billed(0)).toBe(1);
    expect(billed(59)).toBe(1);
    expect(billed(61)).toBe(2);
    expect(billed(600)).toBe(10);
  });

  it("adds up the month, per workflow, largest first", () => {
    const r = monthMinutes([
      { workflow: "video-renderer", seconds: 290 },
      { workflow: "video-renderer", seconds: 130 },
      { workflow: "database-backup", seconds: 40 },
    ]);
    expect(r.total).toBe(5 + 3 + 1);
    expect(r.byWorkflow).toEqual([
      { workflow: "video-renderer", minutes: 8, runs: 2 },
      { workflow: "database-backup", minutes: 1, runs: 1 },
    ]);
  });

  it("projects the month's end from the pace so far", () => {
    // 300 minutes in the first 10 days of a 30-day month: 900 by the end.
    expect(projectedMinutes(300, new Date("2026-11-11T00:00:00Z"))).toBe(900);
    // Early on day one, a few minutes do not project to thousands.
    expect(projectedMinutes(5, new Date("2026-11-01T01:00:00Z"))).toBeLessThan(700);
  });

  it("warns at 80% used or when on course to pass the budget", () => {
    expect(minutesLevel(100, 400, 1000)).toBe("ok");
    expect(minutesLevel(800, 900, 1000)).toBe("warn");
    expect(minutesLevel(400, 1100, 1000)).toBe("warn");
    expect(minutesLevel(1000, 1000, 1000)).toBe("over");
  });

  it("reads the budget from GITHUB_MINUTES_BUDGET, else 1,000", () => {
    expect(minutesBudget({})).toBe(1000);
    expect(minutesBudget({ GITHUB_MINUTES_BUDGET: "2000" })).toBe(2000);
    expect(minutesBudget({ GITHUB_MINUTES_BUDGET: "lots" })).toBe(1000);
  });
});
