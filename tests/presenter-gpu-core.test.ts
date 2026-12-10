import { describe, expect, it } from "vitest";
import {
  bearerToken,
  GPU_LIMITS,
  GPU_SIDE_BY_SIDE,
  GPU_SIDE_BY_SIDE_MINUTES,
  gpuCardMinutes,
  gpuSlots,
  GPU_REST_HOURS,
  GPU_SILENT_MINUTES,
  GPU_START_MINUTES,
  gpuOrder,
  isGpuProvider,
  mintWorkerKey,
  partAbandoned,
  partOpen,
  readWorkerKey,
  runActive,
  runHours,
  runOverReason,
  WORKER_KEY_MAX_HOURS,
  type GpuRun,
} from "@/lib/media/presenter-gpu-core";

const SECRET = "test-secret-of-the-app";
const RUN = "0b6f1c2a-3d4e-4f50-8a6b-7c8d9e0f1a2b";
const NOW = new Date("2026-12-10T06:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function run(over: Partial<GpuRun>): GpuRun {
  return { id: RUN, provider: "kaggle", status: "finished", started_at: ago(60), seen_at: ago(30), ended_at: ago(30), ...over };
}

describe("worker key", () => {
  it("is read back with its provider, run and expiry", () => {
    const key = mintWorkerKey(SECRET, "kaggle", RUN, NOW, 6);
    const read = readWorkerKey(SECRET, key, NOW);
    expect(read).toEqual({ provider: "kaggle", runId: RUN, expiresAt: new Date(NOW.getTime() + 6 * 3_600_000) });
    expect(key.startsWith("pw1.kaggle.")).toBe(true);
    expect(key).not.toContain(SECRET);
  });

  it("is refused with another secret, changed in any part, or expired", () => {
    const key = mintWorkerKey(SECRET, "colab", RUN, NOW, 2);
    expect(readWorkerKey("another-secret", key, NOW)).toBeNull();
    expect(readWorkerKey(SECRET, key.replace(".colab.", ".modal."), NOW)).toBeNull();
    expect(readWorkerKey(SECRET, key.replace(RUN, "1b6f1c2a-3d4e-4f50-8a6b-7c8d9e0f1a2b"), NOW)).toBeNull();
    const [v, p, r, exp, sig] = key.split(".");
    expect(readWorkerKey(SECRET, [v, p, r, String(Number(exp) + 3600), sig].join("."), NOW)).toBeNull();
    expect(readWorkerKey(SECRET, `${key.slice(0, -2)}AA`, NOW)).toBeNull();
    expect(readWorkerKey(SECRET, key, new Date(NOW.getTime() + 2 * 3_600_000))).toBeNull();
    expect(readWorkerKey(SECRET, key, new Date(NOW.getTime() + 2 * 3_600_000 - 1000))).not.toBeNull();
  });

  it("never lives longer than the longest a key is given", () => {
    const key = mintWorkerKey(SECRET, "modal", RUN, NOW, 100);
    expect(readWorkerKey(SECRET, key, NOW)?.expiresAt.getTime()).toBe(NOW.getTime() + WORKER_KEY_MAX_HOURS * 3_600_000);
  });

  it("is refused without a secret, for anything that is not a key, and is not minted for others", () => {
    const key = mintWorkerKey(SECRET, "kaggle", RUN, NOW);
    expect(readWorkerKey(undefined, key, NOW)).toBeNull();
    expect(readWorkerKey("", key, NOW)).toBeNull();
    for (const bad of [null, undefined, "", "Bearer x", SECRET, "pw1.kaggle.x.1.y", `${key}.extra`, "x".repeat(500)]) {
      expect(readWorkerKey(SECRET, bad, NOW)).toBeNull();
    }
    expect(() => mintWorkerKey("", "kaggle", RUN, NOW)).toThrow();
    expect(() => mintWorkerKey(SECRET, "github" as never, RUN, NOW)).toThrow();
    expect(() => mintWorkerKey(SECRET, "kaggle", "not-a-run", NOW)).toThrow();
  });

  it("is taken from a Bearer header", () => {
    expect(bearerToken("Bearer pw1.a.b.c.d")).toBe("pw1.a.b.c.d");
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});

describe("providers", () => {
  it("knows the three providers only", () => {
    expect(["modal", "kaggle", "colab"].every(isGpuProvider)).toBe(true);
    expect(isGpuProvider("github")).toBe(false);
  });

  it("tries Modal, then Colab, then Kaggle, only those with keys", () => {
    expect(gpuOrder(["kaggle", "colab", "modal"], [], NOW).order).toEqual(["modal", "colab", "kaggle"]);
    const plan = gpuOrder(["kaggle"], [], NOW);
    expect(plan.order).toEqual(["kaggle"]);
    expect(plan.skipped.map((s) => s.provider)).toEqual(["modal", "colab"]);
    expect(gpuOrder([], [], NOW).order).toEqual([]);
  });

  it("leaves out a provider whose allowance is used", () => {
    const week = Array.from({ length: 5 }, (_, i) =>
      run({ id: `r${i}`, started_at: ago(60 * 24 * i + 400), ended_at: ago(60 * 24 * i + 100), seen_at: ago(60 * 24 * i + 100) }),
    );
    expect(week.reduce((s, r) => s + runHours(r, NOW), 0)).toBeCloseTo(GPU_LIMITS.kaggle.hours);
    const plan = gpuOrder(["kaggle", "colab"], week, NOW);
    expect(plan.order).toEqual(["colab"]);
    expect(plan.skipped.find((s) => s.provider === "kaggle")?.reason).toMatch(/25 hours used/);
    // Runs older than the window no longer count.
    const old = week.map((r) => ({ ...r, started_at: ago(60 * 24 * 8), ended_at: ago(60 * 24 * 8 - 300), seen_at: null }));
    expect(gpuOrder(["kaggle"], old, NOW).order).toEqual(["kaggle"]);
  });

  it("rests a provider for a while after it failed", () => {
    const failed = run({ status: "failed", ended_at: ago(30) });
    expect(gpuOrder(["kaggle", "colab"], [failed], NOW).order).toEqual(["colab"]);
    const longAgo = run({ status: "failed", started_at: ago(GPU_REST_HOURS * 60 + 60), ended_at: ago(GPU_REST_HOURS * 60 + 1) });
    expect(gpuOrder(["kaggle"], [longAgo], NOW).order).toEqual(["kaggle"]);
  });

  it("reports a run still going", () => {
    const going = run({ status: "working", ended_at: null, seen_at: ago(5) });
    expect(gpuOrder(["kaggle"], [going], NOW).active?.id).toBe(RUN);
    expect(gpuOrder(["kaggle"], [going], NOW).running.map((r) => r.id)).toEqual([RUN]);
  });

  it("reports every run still going when two ran side by side", () => {
    const colab = run({ id: "c1", provider: "colab", status: "working", ended_at: null, seen_at: ago(2) });
    const kaggle = run({ id: "k1", provider: "kaggle", status: "starting", started_at: ago(20), ended_at: null, seen_at: null });
    const done = run({ id: "d1", provider: "colab" });
    const plan = gpuOrder(["colab", "kaggle"], [colab, kaggle, done], NOW);
    expect(plan.running.map((r) => r.id)).toEqual(["c1", "k1"]);
    expect(plan.active?.id).toBe("c1");
  });
});

describe("side by side", () => {
  it("counts a card's minutes from the work and the parts", () => {
    // 3,000 frames at 0.2 s and 4 parts at 30 s: 10 + 2 minutes.
    expect(gpuCardMinutes(3000, 4)).toBeCloseTo(12);
    expect(gpuCardMinutes(0, 0)).toBe(0);
    expect(gpuCardMinutes(-10, -1)).toBe(0);
  });

  it("keeps one card for a short video or one long video", () => {
    // A 60-second short: a 4-second hook at 30 frames a second, the rest in
    // the circle at 25, in 7 parts: about 9 minutes of card time.
    const short = gpuCardMinutes(120 * 1.5 + 56 * 25, 7);
    expect(short).toBeLessThan(10);
    expect(gpuSlots(short)).toBe(1);
    // An 8-minute long video: a 90-second hook, in 16 parts: under an hour.
    const long = gpuCardMinutes(90 * 30 * 1.5 + 390 * 25, 16);
    expect(long).toBeGreaterThan(45);
    expect(gpuSlots(long)).toBe(1);
    // Two long videos waiting: two cards side by side.
    expect(gpuSlots(2 * long)).toBe(GPU_SIDE_BY_SIDE);
  });

  it("runs two providers only above the threshold", () => {
    expect(gpuSlots(GPU_SIDE_BY_SIDE_MINUTES)).toBe(1);
    expect(gpuSlots(GPU_SIDE_BY_SIDE_MINUTES + 1)).toBe(2);
  });
});

describe("runs", () => {
  it("counts a run's time to its end, or to now while it runs", () => {
    expect(runHours(run({ started_at: ago(90), ended_at: ago(30) }), NOW)).toBeCloseTo(1);
    expect(runHours(run({ status: "working", started_at: ago(120), ended_at: null, seen_at: ago(1) }), NOW)).toBeCloseTo(2);
    expect(runHours(run({ status: "working", started_at: ago(60 * 30), ended_at: null }), NOW)).toBe(12);
  });

  it("is active until it misses its start or goes silent", () => {
    const starting = run({ status: "starting", started_at: ago(GPU_START_MINUTES.kaggle - 1), seen_at: null, ended_at: null });
    expect(runActive(starting, NOW)).toBe(true);
    expect(runOverReason(starting, NOW)).toBeNull();
    const late = { ...starting, started_at: ago(GPU_START_MINUTES.kaggle + 1) };
    expect(runActive(late, NOW)).toBe(false);
    expect(runOverReason(late, NOW)).toMatch(/did not take a part within 60 minutes/);
    const silent = run({ status: "working", started_at: ago(90), seen_at: ago(GPU_SILENT_MINUTES + 1), ended_at: null });
    expect(runActive(silent, NOW)).toBe(false);
    expect(runOverReason(silent, NOW)).toMatch(/nothing heard/);
    expect(runActive(run({}), NOW)).toBe(false);
    expect(runOverReason(run({}), NOW)).toBeNull();
  });

  it("waits longer for Kaggle, whose queue holds a run for about 30 minutes", () => {
    expect(GPU_START_MINUTES.kaggle).toBeGreaterThan(GPU_START_MINUTES.colab);
    const queued = { status: "starting" as const, started_at: ago(45), seen_at: null, ended_at: null };
    expect(runActive(run({ ...queued, provider: "kaggle" }), NOW)).toBe(true);
    expect(runActive(run({ ...queued, provider: "colab" }), NOW)).toBe(false);
    expect(runOverReason(run({ ...queued, provider: "colab" }), NOW)).toMatch(/within 30 minutes/);
  });
});

describe("parts", () => {
  const STUCK = 150;
  it("offers a part again when its lease runs out", () => {
    const leased = { status: "working", tries: 1, claimed_at: ago(10), lease_until: ago(-20) };
    expect(partAbandoned(leased, NOW, STUCK)).toBe(false);
    expect(partAbandoned({ ...leased, lease_until: ago(1) }, NOW, STUCK)).toBe(true);
  });

  it("without a lease, after the stuck time, as before", () => {
    expect(partAbandoned({ status: "working", tries: 1, claimed_at: ago(STUCK - 1), lease_until: null }, NOW, STUCK)).toBe(false);
    expect(partAbandoned({ status: "working", tries: 1, claimed_at: ago(STUCK + 1) }, NOW, STUCK)).toBe(true);
    expect(partAbandoned({ status: "done", tries: 1, claimed_at: ago(999) }, NOW, STUCK)).toBe(false);
  });

  it("is open while waiting or abandoned, with tries left", () => {
    expect(partOpen({ status: "waiting", tries: 0, claimed_at: null }, NOW, STUCK, 3)).toBe(true);
    expect(partOpen({ status: "waiting", tries: 3, claimed_at: null }, NOW, STUCK, 3)).toBe(false);
    expect(partOpen({ status: "working", tries: 1, claimed_at: ago(5), lease_until: ago(1) }, NOW, STUCK, 3)).toBe(true);
    expect(partOpen({ status: "working", tries: 1, claimed_at: ago(5), lease_until: ago(-5) }, NOW, STUCK, 3)).toBe(false);
  });
});
