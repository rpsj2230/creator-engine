import { describe, expect, it } from "vitest";
import { byTime, clock, dayTimes, postTime, timeText } from "@/lib/content/post-time";
import { defaultSchedule, type PostingSchedule } from "@/lib/content/posting-schedule";

const schedule: PostingSchedule = { ...defaultSchedule("Asia/Singapore"), weekdayTimes: ["12:30", "19:30", "21:00"], weekendTimes: ["10:00", "19:00"] };

describe("when a post goes out", () => {
  it("is its first publish time, else its earliest scheduled time", () => {
    expect(postTime([{ platform: "youtube", status: "published", published_at: "2026-11-26T11:31:00Z" }, { platform: "instagram", status: "published", published_at: "2026-11-26T11:30:00Z" }])).toEqual({ at: "2026-11-26T11:30:00Z", kind: "published" });
    expect(postTime([{ platform: "youtube", status: "queued", scheduled_at: "2026-11-27T11:30:00Z" }, { platform: "facebook", status: "queued", scheduled_at: "2026-11-27T11:30:00Z" }])).toEqual({ at: "2026-11-27T11:30:00Z", kind: "scheduled" });
    expect(postTime([])).toEqual({ at: null, kind: "none" });
  });

  it("gives posts not scheduled yet the day's posting times not taken, in order", () => {
    // Thursday 26 Nov 2026: 12:30, 19:30 and 21:00 in Singapore (04:30, 11:30, 13:00 UTC).
    const jobs = new Map([["s", [{ platform: "youtube", status: "queued", scheduled_at: "2026-11-26T11:30:00.000Z" }]]]);
    const times = dayTimes("2026-11-26", [{ id: "a", createdAt: "1" }, { id: "s" }, { id: "b", createdAt: "2" }, { id: "c", createdAt: "3" }], jobs, schedule);
    expect(times.get("s")).toEqual({ at: "2026-11-26T11:30:00.000Z", kind: "scheduled" });
    expect(times.get("a")).toEqual({ at: "2026-11-26T04:30:00.000Z", kind: "planned" });
    expect(times.get("b")).toEqual({ at: "2026-11-26T13:00:00.000Z", kind: "planned" });
    expect(times.get("c")).toEqual({ at: null, kind: "none" });
    expect(byTime([{ id: "c" }, { id: "b" }, { id: "s" }, { id: "a" }], times).map((p) => p.id)).toEqual(["a", "s", "b", "c"]);
  });

  it("reads the time in the audience's zone", () => {
    expect(clock("2026-11-26T11:30:00Z", "Asia/Singapore")).toBe("7:30 pm");
    expect(timeText({ at: "2026-11-26T11:31:00Z", kind: "published" }, "Asia/Singapore")).toBe("Published 7:31 pm");
    expect(timeText({ at: "2026-11-26T04:30:00Z", kind: "planned" }, "Asia/Singapore")).toBe("About 12:30 pm");
  });
});
