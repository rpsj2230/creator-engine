import { describe, expect, it } from "vitest";
import {
  backgroundWritingAllowed,
  CPU_ALERT_KEY,
  CPU_ALLOWANCE_MS,
  CPU_STAGE,
  estimateUsedMs,
  formatCpu,
  formatReset,
  guardAlert,
  guardBanner,
  isMachinePath,
  machineRouteAllowed,
  parseCycleEnd,
  parseGuardState,
  parseUsageText,
  shouldReport,
  stageFor,
  upkeepFactor,
  usedPercent,
  type CpuGuardState,
} from "@/lib/cpu-guard-core";
import { ALERT_KEYS } from "@/lib/alerts";
import { dueUpkeep } from "@/lib/upkeep-core";

const H = 3_600_000;
const state = (over: Partial<CpuGuardState> = {}): CpuGuardState => ({
  stage: CPU_STAGE.normal,
  usedMs: 0,
  allowanceMs: CPU_ALLOWANCE_MS,
  measuredMs: 0,
  readingMs: null,
  readingAt: null,
  cycleStart: "2026-12-31T07:30:00.000Z",
  cycleEnd: "2027-01-31T07:30:00.000Z",
  alertedStage: 0,
  ...over,
});

describe("stages of the month's allowance", () => {
  it("steps at 60, 70, 80 and 95 percent of four hours", () => {
    expect(CPU_ALLOWANCE_MS).toBe(4 * H);
    expect(stageFor(0, 4 * H)).toBe(CPU_STAGE.normal);
    expect(stageFor(0.59 * 4 * H, 4 * H)).toBe(CPU_STAGE.normal);
    expect(stageFor(0.6 * 4 * H, 4 * H)).toBe(CPU_STAGE.notice);
    expect(stageFor(0.7 * 4 * H, 4 * H)).toBe(CPU_STAGE.slow);
    expect(stageFor(0.8 * 4 * H, 4 * H)).toBe(CPU_STAGE.stop);
    expect(stageFor(0.95 * 4 * H, 4 * H)).toBe(CPU_STAGE.pagesOnly);
    expect(stageFor(5 * H, 4 * H)).toBe(CPU_STAGE.pagesOnly);
  });
  it("is normal when the allowance is unknown", () => {
    expect(stageFor(10 * H, 0)).toBe(CPU_STAGE.normal);
    expect(stageFor(Number.NaN, 4 * H)).toBe(CPU_STAGE.normal);
  });
});

describe("the month's use", () => {
  it("is what the app measured until the owner enters Vercel's figure", () => {
    expect(estimateUsedMs({ measuredMs: 1000 })).toBe(1000);
  });
  it("takes Vercel's figure plus what was measured since, when that is higher", () => {
    // Read 2 h on Vercel when the app had measured 1 h; the app has measured 30 min more since.
    expect(estimateUsedMs({ measuredMs: 1.5 * H, readingMs: 2 * H, readingMeasuredMs: 1 * H })).toBe(2.5 * H);
  });
  it("never goes below what the app measured", () => {
    expect(estimateUsedMs({ measuredMs: 3 * H, readingMs: 1 * H, readingMeasuredMs: 3 * H })).toBe(3 * H);
  });
});

describe("the database's answer", () => {
  it("is read into a typed state", () => {
    const s = parseGuardState({ stage: 3, used_ms: 12_000_000, allowance_ms: 14_400_000, measured_ms: "11000000", reading_ms: null, cycle_end: "2027-01-31T07:30:00+00:00", alerted_stage: 1 });
    expect(s).toMatchObject({ stage: 3, usedMs: 12_000_000, allowanceMs: 14_400_000, measuredMs: 11_000_000, readingMs: null, alertedStage: 1 });
    expect(usedPercent(s!)).toBe(83);
  });
  it("is null when it is not the guard's state (before migration 0038)", () => {
    expect(parseGuardState(null)).toBeNull();
    expect(parseGuardState([])).toBeNull();
    expect(parseGuardState({ message: "Could not find the function" })).toBeNull();
  });
  it("keeps the stage within 0 to 4", () => {
    expect(parseGuardState({ stage: 9, allowance_ms: 1 })?.stage).toBe(4);
    expect(parseGuardState({ stage: -2, allowance_ms: 1 })?.stage).toBe(0);
  });
});

describe("when an instance sends its count", () => {
  it("sends once a quarter of a second has built up, or after a minute with anything", () => {
    expect(shouldReport(300, 1000)).toBe(true);
    expect(shouldReport(100, 1000)).toBe(false);
    expect(shouldReport(100, 61_000)).toBe(true);
    expect(shouldReport(2, 600_000)).toBe(false);
    // A new instance (never sent) sends its start-up at once.
    expect(shouldReport(40, Date.now())).toBe(true);
  });
});

describe("the routes machines call", () => {
  it("recognises them", () => {
    expect(isMachinePath("/api/cron/worker")).toBe(true);
    expect(isMachinePath("/api/render/claim")).toBe(true);
    expect(isMachinePath("/api/batch/briefs")).toBe(true);
    expect(isMachinePath("/api/content/x")).toBe(false);
    expect(isMachinePath("/api/cronjob")).toBe(false);
    expect(isMachinePath("/")).toBe(false);
  });
  it("all answer below 80%", () => {
    for (const path of ["/api/cron/worker", "/api/cron/dispatch", "/api/batch/briefs", "/api/render/claim"]) expect(machineRouteAllowed(path, CPU_STAGE.slow)).toBe(true);
  });
  it("from 80%, only the publisher, the System check and (until 95%) the video worker answer", () => {
    expect(machineRouteAllowed("/api/cron/worker", CPU_STAGE.stop)).toBe(false);
    expect(machineRouteAllowed("/api/cron/dispatch", CPU_STAGE.stop)).toBe(false);
    expect(machineRouteAllowed("/api/cron/evergreen", CPU_STAGE.stop)).toBe(false);
    expect(machineRouteAllowed("/api/cron/usage", CPU_STAGE.stop)).toBe(false);
    expect(machineRouteAllowed("/api/batch/briefs", CPU_STAGE.stop)).toBe(false);
    expect(machineRouteAllowed("/api/cron/publish", CPU_STAGE.stop)).toBe(true);
    expect(machineRouteAllowed("/api/cron/system-check", CPU_STAGE.stop)).toBe(true);
    expect(machineRouteAllowed("/api/render/claim", CPU_STAGE.stop)).toBe(true);
    expect(machineRouteAllowed("/api/render/claim", CPU_STAGE.pagesOnly)).toBe(false);
    expect(machineRouteAllowed("/api/cron/publish", CPU_STAGE.pagesOnly)).toBe(true);
  });
  it("never touches the app's pages", () => {
    expect(machineRouteAllowed("/", CPU_STAGE.pagesOnly)).toBe(true);
    expect(machineRouteAllowed("/content", CPU_STAGE.pagesOnly)).toBe(true);
    expect(machineRouteAllowed("/learn/ai-decoded/1", CPU_STAGE.pagesOnly)).toBe(true);
  });
});

describe("slow mode", () => {
  it("stretches the upkeep three times and pauses background writing from 70%", () => {
    expect(upkeepFactor(CPU_STAGE.notice)).toBe(1);
    expect(upkeepFactor(CPU_STAGE.slow)).toBe(3);
    expect(backgroundWritingAllowed(CPU_STAGE.notice)).toBe(true);
    expect(backgroundWritingAllowed(CPU_STAGE.slow)).toBe(false);
  });
  it("makes a 30-minute upkeep task wait 90 minutes", () => {
    const now = new Date("2027-01-10T10:00:00Z");
    const last = { alerts: "2027-01-10T09:00:00Z" };
    expect(dueUpkeep(last, now, ["alerts"]).has("alerts")).toBe(true);
    expect(dueUpkeep(last, now, ["alerts"], 3).has("alerts")).toBe(false);
    expect(dueUpkeep(last, new Date("2027-01-10T10:30:00Z"), ["alerts"], 3).has("alerts")).toBe(true);
  });
});

describe("the owner's reading of Vercel's Usage page", () => {
  it("accepts the ways Vercel and people write it", () => {
    expect(parseUsageText("4h 9m")).toBe(4 * H + 9 * 60_000);
    expect(parseUsageText("4 h 9 min")).toBe(4 * H + 9 * 60_000);
    expect(parseUsageText("1h")).toBe(H);
    expect(parseUsageText("45m")).toBe(45 * 60_000);
    expect(parseUsageText("45 minutes")).toBe(45 * 60_000);
    expect(parseUsageText("2.5h")).toBe(2.5 * H);
    expect(parseUsageText("1h 2m 30s")).toBe(H + 2 * 60_000 + 30_000);
    expect(parseUsageText("90")).toBe(90 * 60_000);
  });
  it("refuses anything else", () => {
    for (const text of ["", "abc", "h", "4x", "-5m", "1001h", "4h; rm"]) expect(parseUsageText(text)).toBeNull();
  });
  it("reads the reset moment in India time, a date alone meaning the end of that day", () => {
    expect(parseCycleEnd("2026-12-31 13:00")?.toISOString()).toBe("2026-12-31T07:30:00.000Z");
    expect(parseCycleEnd("2027-01-30")?.toISOString()).toBe("2027-01-30T18:29:00.000Z");
    expect(parseCycleEnd("2027-02-30")).toBeNull();
    expect(parseCycleEnd("2027-01-30 25:00")).toBeNull();
    expect(parseCycleEnd("30/01/2027")).toBeNull();
  });
});

describe("what the owner sees", () => {
  it("shows amounts of computing time plainly", () => {
    expect(formatCpu(4 * H + 9 * 60_000)).toBe("4 h 9 min");
    expect(formatCpu(4 * H)).toBe("4 h");
    expect(formatCpu(45 * 60_000)).toBe("45 min");
  });
  it("shows the reset in the brand's zone", () => {
    const text = formatReset("2027-01-31T07:30:00.000Z", "Asia/Kolkata");
    expect(text).toContain("31 Jan");
    expect(text).toContain("1:00 pm");
    expect(text).toContain("IST");
  });
  it("has no banner below 60%, a note in between, and a warning from 80%", () => {
    expect(guardBanner(state({ stage: 0, usedMs: H }), "Asia/Kolkata")).toBeNull();
    expect(guardBanner(state({ stage: 1, usedMs: 0.62 * 4 * H }), "Asia/Kolkata")).toMatchObject({ tone: "note" });
    expect(guardBanner(state({ stage: 2, usedMs: 0.72 * 4 * H }), "Asia/Kolkata")?.text).toContain("Slow mode");
    const stop = guardBanner(state({ stage: 3, usedMs: 0.82 * 4 * H }), "Asia/Kolkata");
    expect(stop?.tone).toBe("warning");
    expect(stop?.text).toContain("82%");
    expect(stop?.text).toContain("posts go out from GitHub");
    expect(guardBanner(state({ stage: 4, usedMs: 0.96 * 4 * H }), "Asia/Kolkata")?.text).toContain("Pages only");
  });
  it("alerts with the app's fixed label, so each stage updates one alert", () => {
    expect(CPU_ALERT_KEY).toBe(ALERT_KEYS.cpu);
    for (const stage of [1, 2, 3, 4] as const) {
      const a = guardAlert(state({ stage, usedMs: 0.8 * 4 * H }), "Asia/Kolkata");
      expect(a.title.startsWith(CPU_ALERT_KEY)).toBe(true);
      expect(a.body).toContain("resumes by itself");
    }
    expect(guardAlert(state({ stage: 3 }), "Asia/Kolkata").severity).toBe("critical");
    expect(guardAlert(state({ stage: 1 }), "Asia/Kolkata").severity).toBe("warning");
  });
});
