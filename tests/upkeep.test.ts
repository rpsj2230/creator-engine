import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dueUpkeep, MAX_CHAIN, parseUpkeepLog, shouldContinue, UPKEEP_EVERY_MINUTES } from "@/lib/upkeep-core";

const now = new Date("2026-12-02T10:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe("background upkeep runs at its own interval, not on every call", () => {
  it("everything is due the first time", () => {
    expect(dueUpkeep({}, now).size).toBe(Object.keys(UPKEEP_EVERY_MINUTES).length);
  });
  it("a task waits for its interval (with a minute's slack for an early timer)", () => {
    const due = dueUpkeep({ alerts: ago(10), keeper: ago(59), hindi: ago(300), media: ago(29.5), cleanup: ago(400) }, now);
    expect(due.has("alerts")).toBe(false);
    expect(due.has("keeper")).toBe(true); // 60 minutes, fired a minute early
    expect(due.has("hindi")).toBe(false); // twice a day
    expect(due.has("media")).toBe(true);
    expect(due.has("cleanup")).toBe(true);
  });
  it("only the asked-for tasks are considered (the publisher's three)", () => {
    expect([...dueUpkeep({ results: ago(10) }, now, ["connections", "dated", "results"])].sort()).toEqual(["connections", "dated"]);
  });
  it("reads only known tasks with a time", () => {
    expect(parseUpkeepLog({ alerts: "2026-12-02T09:00:00Z", nonsense: "x", keeper: 5 })).toEqual({ alerts: "2026-12-02T09:00:00Z" });
    expect(parseUpkeepLog(null)).toEqual({});
  });
});

describe("the worker continues the writing at once only after real progress", () => {
  it("continues after a finished post while more are due, up to a few runs", () => {
    expect(shouldContinue(["done", "done"], 3, 0)).toBe(true);
    expect(shouldContinue(["done"], 3, MAX_CHAIN - 1)).toBe(true);
    expect(shouldContinue(["done"], 3, MAX_CHAIN)).toBe(false);
  });
  it("never loops on failing or resting models, or with nothing left", () => {
    expect(shouldContinue(["failed", "failed"], 5, 0)).toBe(false);
    expect(shouldContinue(["done", "waiting: models resting"], 5, 0)).toBe(false);
    expect(shouldContinue(["done"], 0, 0)).toBe(false);
  });
});

describe("the database timer wakes the app only when there is work (migration 0036)", () => {
  const sql = readFileSync("supabase/migrations/0036_lighter_timer.sql", "utf8");
  it("keeps the three job names, so running it replaces the old ten-minute jobs", () => {
    for (const name of ["creator-engine-worker", "creator-engine-publish", "creator-engine-dispatch"]) expect(sql).toContain(`'${name}'`);
  });
  it("checks for due writing, due posts and waiting story parts before calling the app", () => {
    expect(sql).toMatch(/generation_jobs[\s\S]*status in \('queued', 'waiting'\) and next_attempt_at <= now\(\)/);
    expect(sql).toMatch(/publish_jobs[\s\S]*status = 'queued' and scheduled_at <= now\(\)/);
    expect(sql).toContain("social.instagram_story_pending");
    // A Story whose parts are all posted no longer wakes anything.
    expect(sql).toMatch(/not exists \([\s\S]*social\.instagram_story_done[\s\S]*d\.entity_id = p\.entity_id/);
    expect(sql).toContain("'6 * * * *'");
  });
});

describe("a page waiting for background work re-reads itself less and less, then stops", () => {
  it("checks often at first, then up to once a minute, and stops after 15 minutes", async () => {
    const { refreshDelays, REFRESH_STOP_AFTER_SECONDS } = await import("@/lib/refresh-core");
    const d = refreshDelays(8);
    expect(d.slice(0, 6)).toEqual([8, 8, 8, 8, 8, 8]);
    expect(Math.max(...d)).toBe(60);
    expect(d.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(REFRESH_STOP_AFTER_SECONDS);
    // About 25 re-reads in 15 minutes instead of 112 at a fixed 8 seconds.
    expect(d.length).toBeLessThan(30);
  });
});
