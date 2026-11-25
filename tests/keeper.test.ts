import { describe, expect, it } from "vitest";
import { dayNeeds, DEFAULT_KEEPER, gapsToFill, parseKeeper, slotsOn } from "@/lib/content/keeper-core";
import { defaultSchedule } from "@/lib/content/posting-schedule";

const sg = defaultSchedule("Asia/Singapore");

describe("the slot keeper", () => {
  it("reads its settings safely", () => {
    expect(parseKeeper(null)).toEqual(DEFAULT_KEEPER);
    expect(parseKeeper({ enabled: false, perDay: 2, planDays: 99, shelfSize: -3, fillHours: 12 })).toEqual({ enabled: false, perDay: 2, planDays: 30, shelfSize: 0, fillHours: 12 });
  });
  it("counts a day's posting times, only those still ahead on the day itself", () => {
    // Wednesday 25 Nov 2026: weekday times 8:30, 13:00, 20:00 in Singapore.
    expect(slotsOn(sg, "2026-11-25", "schedule")).toHaveLength(3);
    expect(slotsOn(sg, "2026-11-25", 1)).toHaveLength(1);
    // 14:00 Singapore time: only 20:00 is still ahead.
    expect(slotsOn(sg, "2026-11-25", "schedule", new Date("2026-11-25T06:00:00Z"))).toHaveLength(1);
    expect(slotsOn(sg, "2026-11-28", "schedule")).toHaveLength(2);
  });
  it("knows what a day still needs", () => {
    expect(dayNeeds({ date: "d", slots: 3, planned: 1, approved: 1, scheduled: 0 })).toEqual({ toPlan: 2, notApproved: 2, notScheduled: 1 });
  });
  it("fills only close times that have no scheduled post", () => {
    const now = new Date("2026-11-25T00:00:00Z");
    const times = slotsOn(sg, "2026-11-25", "schedule", now);
    const tomorrow = slotsOn(sg, "2026-11-27", "schedule");
    const days = [
      { date: "2026-11-25", times, slots: times.length, planned: 3, approved: 2, scheduled: 1 },
      { date: "2026-11-27", times: tomorrow, slots: 3, planned: 0, approved: 0, scheduled: 0 },
    ];
    // Within 24 hours: today's times only; one is scheduled, two are not (approved-but-unscheduled do not count).
    expect(gapsToFill(days, now, 24)).toEqual([{ date: "2026-11-25", count: 2 }]);
    expect(gapsToFill(days, now, 72)).toEqual([{ date: "2026-11-25", count: 2 }, { date: "2026-11-27", count: 3 }]);
  });
});
