import { describe, expect, it } from "vitest";
import { capacityFor, placeDates, rebalance, type CalendarPost } from "@/lib/campaigns/calendar-core";
import { defaultSchedule } from "@/lib/content/posting-schedule";

const three = () => 3;

describe("shared calendar: dating new posts", () => {
  it("spreads posts around the days other campaigns already filled", () => {
    // 1 to 3 Dec; 1 Dec already has 3 posts from another campaign.
    const taken = new Map([["2026-12-01", 3]]);
    const dates = placeDates("2026-12-01", "2026-12-03", 4, three, taken);
    expect(dates.filter((d) => d === "2026-12-01")).toHaveLength(0);
    expect(dates).toHaveLength(4);
    for (const d of new Set(dates)) expect(dates.filter((x) => x === d).length).toBeLessThanOrEqual(3);
  });

  it("goes on after the end when the dates are full", () => {
    const taken = new Map([["2026-12-01", 3], ["2026-12-02", 3]]);
    expect(placeDates("2026-12-01", "2026-12-02", 2, three, taken)).toEqual(["2026-12-03", "2026-12-03"]);
  });

  it("never dates a post before notBefore", () => {
    expect(placeDates("2026-11-20", "2026-11-28", 3, three, new Map(), "2026-11-26").every((d) => d >= "2026-11-26")).toBe(true);
  });

  it("follows the posting schedule: weekday and weekend times, days off", () => {
    const schedule = { ...defaultSchedule("Asia/Singapore"), days: [1, 2, 3, 4, 5] };
    const cap = capacityFor(schedule, "schedule");
    expect(cap("2026-12-01")).toBe(3); // Tuesday: three weekday times
    expect(cap("2026-12-05")).toBe(0); // Saturday: a day off
    expect(capacityFor(defaultSchedule("Asia/Singapore"), "schedule")("2026-12-05")).toBe(2); // weekend times
    expect(capacityFor(defaultSchedule("Asia/Singapore"), 1)("2026-12-01")).toBe(1);
    const dates = placeDates("2026-12-04", "2026-12-07", 4, cap); // Fri to Mon
    expect(dates.some((d) => d === "2026-12-05" || d === "2026-12-06")).toBe(false);
  });
});

describe("shared calendar: crowded days", () => {
  const post = (id: string, date: string, extra: Partial<CalendarPost> = {}): CalendarPost => ({ id, date, fixed: false, approved: false, createdAt: `2026-11-0${id.length}T00:00:00Z`, ...extra });

  it("moves the extra posts of a crowded day to the nearest days with room", () => {
    const posts = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => post(id, "2026-12-01", { createdAt: `2026-11-1${i}T00:00:00Z` }));
    const moves = rebalance(posts, three, "2026-11-25");
    expect(moves).toHaveLength(4);
    // The latest made move; the first three stay.
    expect(moves.map((m) => m.id).sort()).toEqual(["d", "e", "f", "g"]);
    expect(moves.map((m) => m.to)).toEqual(["2026-12-02", "2026-12-02", "2026-12-02", "2026-12-03"]);
  });

  it("never moves scheduled, published or owner-dated posts, and keeps approved ones before others", () => {
    const posts = [
      post("fixed1", "2026-12-01", { fixed: true }),
      post("fixed2", "2026-12-01", { fixed: true }),
      post("approved", "2026-12-01", { approved: true }),
      post("draft", "2026-12-01"),
    ];
    const moves = rebalance(posts, three, "2026-11-25");
    expect(moves.map((m) => m.id)).toEqual(["draft"]);
  });

  it("stays inside the campaign's dates when there is room, earlier days too", () => {
    const window = { start: "2026-11-28", end: "2026-12-01" };
    const posts = [
      ...["a", "b", "c", "d"].map((id) => post(id, "2026-12-01", { window })),
      post("x", "2026-11-28"),
      post("y", "2026-11-28"),
      post("z", "2026-11-28"),
    ];
    const moves = rebalance(posts, three, "2026-11-25");
    expect(moves).toHaveLength(1);
    expect(moves[0].to).toBe("2026-11-30");
  });

  it("leaves past days and days within their posting times alone", () => {
    const posts = ["a", "b", "c", "d"].map((id) => post(id, "2026-11-20"));
    expect(rebalance(posts, three, "2026-11-25")).toEqual([]);
    expect(rebalance(["a", "b", "c"].map((id) => post(id, "2026-12-01")), three, "2026-11-25")).toEqual([]);
  });
});

describe("posts stay inside their campaign's dates", () => {
  const three = () => 3;

  it("places the extra posts on the least crowded days inside the dates, never after them", async () => {
    const { placeDates } = await import("@/lib/campaigns/calendar-core");
    const taken = new Map([["2026-11-27", 3], ["2026-11-28", 3], ["2026-11-29", 2]]);
    const dates = placeDates("2026-11-27", "2026-11-29", 4, three, taken, undefined, { inside: true });
    expect(dates.every((d) => d >= "2026-11-27" && d <= "2026-11-29")).toBe(true);
    // One free time on the 29th, then extra posts spread over the full days.
    expect(dates.filter((d) => d === "2026-11-29").length).toBeGreaterThanOrEqual(1);
    // Without "inside", the old rule: after the end.
    expect(placeDates("2026-11-27", "2026-11-29", 4, three, taken).some((d) => d > "2026-11-29")).toBe(true);
  });

  it("evening out never moves a post out of a campaign with an end date", async () => {
    const { rebalance } = await import("@/lib/campaigns/calendar-core");
    const posts = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, date: "2026-11-28", fixed: false, approved: false, createdAt: `2026-11-0${i + 1}`, window: { start: "2026-11-27", end: "2026-11-28" } }));
    const full = Array.from({ length: 3 }, (_, i) => ({ id: `o${i}`, date: "2026-11-27", fixed: true, approved: true, createdAt: "2026-11-01" }));
    const moves = rebalance([...posts, ...full], three, "2026-11-26");
    expect(moves.every((m) => m.to >= "2026-11-27" && m.to <= "2026-11-28")).toBe(true);
    expect(moves).toHaveLength(0);
    // Without an end date it may still move later.
    const open = posts.map((p) => ({ ...p, window: { start: "2026-11-27", end: null } }));
    expect(rebalance([...open, ...full], three, "2026-11-26").length).toBe(2);
  });

  it("finds posts outside the dates and posts over a day's times, and where they could go after", async () => {
    const { campaignFit, firstFreeDays } = await import("@/lib/campaigns/calendar-core");
    const posts = [
      { id: "a", date: "2026-11-28", fixed: false, createdAt: "2026-11-01" },
      { id: "b", date: "2026-11-28", fixed: false, createdAt: "2026-11-02" },
      { id: "c", date: "2026-12-02", fixed: false, createdAt: "2026-11-03" },
      { id: "d", date: "2026-12-03", fixed: true, createdAt: "2026-11-04" },
    ];
    const totals = new Map([["2026-11-28", 4], ["2026-12-02", 1], ["2026-12-03", 1]]);
    const fit = campaignFit(posts, { start: "2026-11-26", end: "2026-11-30" }, totals, three, "2026-11-26");
    expect(fit.outside.map((p) => p.id)).toEqual(["c"]);
    expect(fit.extra.map((p) => p.id)).toEqual(["b"]);
    expect(campaignFit(posts, { start: "2026-11-26", end: "2026-11-30" }, totals, three, "2026-11-26", new Set(["b"])).extra).toEqual([]);
    expect(firstFreeDays("2026-11-30", 4, three, new Map([["2026-12-01", 2]]))).toEqual(["2026-12-01", "2026-12-02", "2026-12-02", "2026-12-02"]);
  });
});

describe("scheduled posts outside the campaign", () => {
  it("are listed as outside (to bring back and schedule again), never as extra on their day", async () => {
    const { campaignFit } = await import("@/lib/campaigns/calendar-core");
    const three = () => 3;
    const posts = [
      { id: "s", date: "2026-12-02", fixed: false, scheduled: true, createdAt: "2026-11-01" },
      { id: "p", date: "2026-12-03", fixed: true, createdAt: "2026-11-01" },
      { id: "x", date: "2026-11-28", fixed: false, scheduled: true, createdAt: "2026-11-02" },
    ];
    const totals = new Map([["2026-11-28", 5]]);
    const fit = campaignFit(posts, { start: "2026-11-26", end: "2026-11-30" }, totals, three, "2026-11-26");
    expect(fit.outside.map((p) => p.id)).toEqual(["s"]);
    expect(fit.extra).toEqual([]);
  });
});
