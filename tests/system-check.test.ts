import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SLIDE_TAG } from "@/lib/media/slides-queue";
import { isSystemMade, SYSTEM_TAGS, VIDEO_TAG } from "@/lib/media/system-media";
import { ago, aiHistoryCheck, callerOf, databaseCheck, MIGRATION_PROBES, proofSummary, STAGES, tally, timerCheck, verdict, type Check } from "@/lib/system-check-core";

const NOW = new Date("2026-11-24T12:00:00Z");
const before = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const check = (state: Check["state"], id: string = state): Check => ({ id, stage: "foundations", label: id, state, detail: "" });

describe("who called a background route", () => {
  it("tells the database timer, GitHub, the app and a person apart", () => {
    expect(callerOf("pg_net/0.14.0")).toBe("database timer");
    expect(callerOf("creator-engine-github")).toBe("GitHub");
    expect(callerOf("creator-engine-app")).toBe("the app");
    expect(callerOf("curl/8.5.0")).toBe("by hand");
    expect(callerOf(null)).toBe("by hand");
  });
});

describe("time in plain words", () => {
  it("reads naturally at every scale", () => {
    expect(ago(before(0.5), NOW)).toBe("just now");
    expect(ago(before(12), NOW)).toBe("12 minutes ago");
    expect(ago(before(180), NOW)).toBe("3 hours ago");
    expect(ago(before(60 * 24 * 5), NOW)).toBe("5 days ago");
    expect(ago(null, NOW)).toBe("never");
    expect(ago("not a date", NOW)).toBe("never");
  });
});

describe("the database timer", () => {
  it("is working when it called within two missed turns", () => {
    expect(timerCheck(before(4), NOW).state).toBe("ok");
    expect(timerCheck(before(24), NOW).state).toBe("ok");
  });
  it("has stopped when it has been silent for longer, and says what to do", () => {
    const stale = timerCheck(before(90), NOW);
    expect(stale.state).toBe("problem");
    expect(stale.fix).toMatch(/Supabase/);
  });
  it("asks for patience, not alarm, before the first call is seen", () => {
    const unseen = timerCheck(null, NOW);
    expect(unseen.state).toBe("attention");
    expect(unseen.fix).toMatch(/0026/);
  });
});

describe("database updates", () => {
  it("is fine when nothing is missing and names each missing file otherwise", () => {
    expect(databaseCheck([]).state).toBe("ok");
    const missing = databaseCheck(["0025_slide_images.sql", "0028_brand_identity.sql"]);
    expect(missing.state).toBe("problem");
    expect(missing.detail).toContain("0025_slide_images.sql");
    expect(missing.detail).toContain("2 database updates are missing");
  });
  it("probes each file once", () => {
    expect(new Set(MIGRATION_PROBES.map((p) => p.file)).size).toBe(MIGRATION_PROBES.length);
  });
});

describe("the overall verdict", () => {
  it("is clean only when nothing needs attention; optional extras do not count against it", () => {
    expect(verdict([check("ok"), check("off")]).tone).toBe("ok");
    expect(verdict([check("ok"), check("attention")]).tone).toBe("attention");
    expect(verdict([check("attention"), check("problem")]).tone).toBe("problem");
    expect(verdict([check("problem"), check("attention")]).text).toMatch(/1 part is not working, and 1 more needs attention/);
  });
  it("counts each state", () => {
    expect(tally([check("ok"), check("ok", "b"), check("off"), check("problem")])).toEqual({ ok: 2, attention: 0, problem: 1, off: 1 });
  });
  it("every check belongs to a known stage", () => {
    expect(STAGES.map((s) => s.id)).toContain(check("ok").stage);
  });
});

describe("the chain from a written post to a published one", () => {
  it("names the next step that has not happened", () => {
    const text = proofSummary([
      { label: "A post was written", done: true, detail: "" },
      { label: "A video was built", done: false, detail: "" },
    ]);
    expect(text).toMatch(/1 of 2/);
    expect(text).toMatch(/a video was built/);
  });
  it("says so when every step has happened", () => {
    expect(proofSummary([{ label: "A post was written", done: true, detail: "" }])).toMatch(/Every step/);
  });
});

describe("recent AI calls", () => {
  it("is fine when most calls succeed, since failures fall over to the next model", () => {
    const fine = aiHistoryCheck(80, 20, before(30), true, NOW);
    expect(fine.state).toBe("ok");
    expect(fine.detail).toMatch(/80 of 100/);
  });
  it("asks for attention when most calls fail, and is a problem when all do", () => {
    expect(aiHistoryCheck(10, 40, before(30), true, NOW).state).toBe("attention");
    expect(aiHistoryCheck(0, 12, null, true, NOW).state).toBe("problem");
  });
  it("does not judge a system with no models or no calls", () => {
    expect(aiHistoryCheck(0, 0, null, false, NOW).state).toBe("off");
    expect(aiHistoryCheck(0, 0, null, true, NOW).state).toBe("attention");
  });
});

describe("files the system made itself", () => {
  it("covers slide images, finished videos and Brand Kit files", () => {
    expect(SYSTEM_TAGS).toContain(SLIDE_TAG);
    expect(isSystemMade([VIDEO_TAG])).toBe(true);
    expect(isSystemMade(["brand-kit", "logo"])).toBe(true);
  });
  it("leaves the owner's own photos and clips alone", () => {
    expect(isSystemMade(["singapore", "office"])).toBe(false);
    expect(isSystemMade(null)).toBe(false);
  });
});
