import { describe, expect, it } from "vitest";
import { defaultSchedule, nextFreeSlot, formatInZone } from "@/lib/content/posting-schedule";
import { parseAutoSchedule } from "@/lib/content/default-channels";

// India: weekdays 8:00 pm, 1:00 pm, 8:30 am; weekends 11:00 am, 8:00 pm.
const india = defaultSchedule("Asia/Kolkata");

describe("scheduling on approval", () => {
  it("is off unless the owner switches it on: approved posts wait to be scheduled", () => {
    expect(parseAutoSchedule(null)).toBe(false);
    expect(parseAutoSchedule({ channels: ["YouTube"] })).toBe(false);
    // The earlier setting, on by default, is no longer read.
    expect(parseAutoSchedule({ channels: [], autoSchedule: true })).toBe(false);
    expect(parseAutoSchedule({ channels: [], scheduleOnApprove: true })).toBe(true);
  });
});

describe("the next free posting time", () => {
  // Tuesday 25 Nov 2026, 10:00 am in India.
  const tuesdayMorning = new Date("2026-11-25T04:30:00Z");

  it("takes today's best time when no post has it", () => {
    const slot = nextFreeSlot(india, tuesdayMorning, new Map());
    expect(slot.date).toBe("2026-11-25");
    expect(formatInZone(slot.at, india.timezone)).toContain("8:00 pm");
  });

  it("takes the next time when today's best is already taken, and so on", () => {
    expect(formatInZone(nextFreeSlot(india, tuesdayMorning, new Map([["2026-11-25", 1]])).at, india.timezone)).toContain("1:00 pm");
    // 8:30 am has passed, so with two posts today the next day's best time is used.
    const full = nextFreeSlot(india, tuesdayMorning, new Map([["2026-11-25", 2]]));
    expect(full.date).toBe("2026-11-26");
    expect(formatInZone(full.at, india.timezone)).toContain("8:00 pm");
  });

  it("never offers a time that is about to pass", () => {
    const sevenFiftyFive = new Date("2026-11-25T14:25:00Z"); // 7:55 pm in India
    const slot = nextFreeSlot(india, sevenFiftyFive, new Map());
    expect(slot.date).toBe("2026-11-26");
  });

  it("gives 2 or 3 posts a day their own times", () => {
    const taken = new Map<string, number>();
    const times: string[] = [];
    for (let i = 0; i < 3; i++) {
      const slot = nextFreeSlot(india, new Date("2026-11-25T00:30:00Z"), taken); // 6:00 am
      taken.set(slot.date, (taken.get(slot.date) ?? 0) + 1);
      times.push(`${slot.date} ${slot.time}`);
    }
    expect(times).toEqual(["2026-11-25 20:00", "2026-11-25 13:00", "2026-11-25 08:30"]);
  });
});
