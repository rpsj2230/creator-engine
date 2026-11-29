import { describe, expect, it } from "vitest";
import { B2_DAILY_FREE_BYTES, budgetForProvider, isFinishedVideoName, mayRead, pickByLoad, readsByTarget, reserveFor, storageDayEnd, storageDayStart, storageLoad, type LoadInput } from "@/lib/storage/read-budget-core";
import { previewArgs } from "@/lib/media/pace";
import { planCleanup } from "@/lib/storage/cleanup-core";

const MB = 1_000_000;

describe("the daily download budget", () => {
  it("is Backblaze's free daily downloads, counted from midnight UTC", () => {
    expect(budgetForProvider("backblaze_b2")).toBe(B2_DAILY_FREE_BYTES);
    expect(budgetForProvider("cloudflare_r2")).toBeNull();
    expect(storageDayStart(new Date("2026-11-29T22:10:00Z"))).toBe("2026-11-29T00:00:00.000Z");
    expect(storageDayEnd(new Date("2026-11-29T22:10:00Z"))).toBe("2026-11-30T00:00:00.000Z");
  });

  it("always lets a post go out, and keeps what today's posts need from previews and background work", () => {
    const state = { budget: 1000 * MB, used: 700 * MB, reserve: 200 * MB };
    expect(mayRead(state, 300 * MB, "publish").ok).toBe(true);
    expect(mayRead(state, 3 * MB, "preview").ok).toBe(true);
    const refused = mayRead(state, 60 * MB, "background");
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("scheduled posts");
    // Making a video may use what is left (it is needed for later posts).
    expect(mayRead(state, 60 * MB, "render").ok).toBe(true);
    expect(mayRead({ ...state, used: 940 * MB }, 20 * MB, "render").ok).toBe(false);
    // Storage without a daily limit is never held back.
    expect(mayRead({ budget: null, used: 0, reserve: 0 }, 9e9, "preview").ok).toBe(true);
  });

  it("reserves one read per channel, two for an Instagram Short (Reel and Story)", () => {
    expect(reserveFor([{ platform: "youtube", bytes: 25 * MB, shortVideo: true }, { platform: "instagram", bytes: 25 * MB, shortVideo: true }, { platform: "instagram", bytes: 30 * MB, shortVideo: false }])).toBe(105 * MB);
  });

  it("adds up today's reads per storage", () => {
    const sums = readsByTarget([{ details: { target: "a", bytes: 10 } }, { details: { target: "a", bytes: 5 } }, { details: { target: "b", bytes: 7 } }, { details: null }, { details: { target: "a", bytes: -3 } }]);
    expect(Object.fromEntries(sums)).toEqual({ a: 15, b: 7 });
  });
});

describe("two Backblaze accounts", () => {
  const t = (id: string, used: number, readToday = 0, pending = 0): LoadInput => ({ id, capacityBytes: 10_000 * MB, usedBytes: used * MB, dailyBudget: B2_DAILY_FREE_BYTES, readToday: readToday * MB, pendingBytes: pending * MB });

  it("knows finished videos from working files", () => {
    expect(isFinishedVideoName("video-abc.mp4")).toBe(true);
    expect(isFinishedVideoName("preview-abc.mp4")).toBe(true);
    expect(isFinishedVideoName("voiceover-abc.mp3")).toBe(false);
  });

  it("puts a working file where there is most room, a finished video where the load is lowest", () => {
    const a = t("a", 1000, 900, 600);
    const b = t("b", 2000, 0, 0);
    expect(pickByLoad([a, b], 0, false)?.id).toBe("a");
    expect(pickByLoad([a, b], 0, true)?.id).toBe("b");
    expect(storageLoad(a, true)).toBeGreaterThan(storageLoad(a, false));
  });

  it("evens out two accounts over many videos", () => {
    const accounts = [t("a", 0), t("b", 0)];
    for (let i = 0; i < 40; i++) {
      const chosen = pickByLoad(accounts, 25 * MB, true)!;
      chosen.usedBytes += 25 * MB;
      chosen.pendingBytes += 75 * MB;
    }
    const [a, b] = accounts;
    expect(Math.abs(a.usedBytes - b.usedBytes)).toBeLessThanOrEqual(25 * MB);
  });

  it("skips a full account", () => {
    expect(pickByLoad([{ ...t("a", 0), capacityBytes: 10 * MB }, t("b", 5000)], 20 * MB, true)?.id).toBe("b");
    expect(pickByLoad([{ ...t("a", 0), capacityBytes: 10 * MB }], 20 * MB, true)).toBeNull();
  });
});

describe("light previews", () => {
  it("are 360 pixels on the short side at a low bit rate, index first", () => {
    const tall = previewArgs("in.mp4", "out.mp4", false).join(" ");
    expect(tall).toContain("scale=360:-2");
    expect(tall).toContain("-maxrate 450k");
    expect(tall).toContain("+faststart");
    expect(previewArgs("in.mp4", "out.mp4", true).join(" ")).toContain("scale=-2:360");
  });

  it("are cleaned up with their post's video", () => {
    const now = Date.parse("2026-12-30T00:00:00Z");
    const preview = { id: "p1", kind: "video", title: "preview-11111111-1111-1111-1111-111111111111.mp4", tags: ["video-preview", "preview-of:post1"], size_bytes: 3 * MB, storage_path: "x", storage_target_id: "t", created_at: "2026-11-01T00:00:00Z", uploaded_by: null };
    const rejected = { id: "post1", status: "rejected", updated_at: "2026-11-01T00:00:00Z", video_asset_id: "v1", voiceover_asset_id: null, slide_asset_ids: null };
    const plan = planCleanup({ assets: [preview], posts: [rejected], jobs: [], keep: new Set(), settings: { auto: false, publishedDays: null }, now });
    expect(plan.rejected.assets.map((a) => a.id)).toEqual(["p1"]);
    const kept = planCleanup({ assets: [preview], posts: [{ ...rejected, status: "approved" }], jobs: [], keep: new Set(), settings: { auto: false, publishedDays: null }, now });
    expect(kept.earlier.assets.length + kept.rejected.assets.length).toBe(0);
  });
});
