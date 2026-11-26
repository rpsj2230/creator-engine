import { describe, expect, it } from "vitest";
import { isAppVideoOrVoice, mbText, parseCleanupSettings, planCleanup, type CleanAsset, type CleanJob, type CleanPost } from "@/lib/storage/cleanup-core";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const video = (n: number, extra: Partial<CleanAsset> = {}): CleanAsset => ({
  id: `v${n}`,
  kind: "video",
  title: `video-${ID(n)}.mp4`,
  size_bytes: 20 * 1048576,
  tags: ["generated-video"],
  created_at: ago(48),
  uploaded_by: null,
  storage_path: `brand/v${n}.mp4`,
  storage_target_id: "b2",
  ...extra,
});
const voice = (n: number): CleanAsset => ({ ...video(n), id: `a${n}`, kind: "audio", title: `voiceover-${ID(n)}.mp3`, tags: [], size_bytes: 1048576, storage_path: `brand/a${n}.mp3` });
const post = (id: string, status: string, v: string | null, a: string | null = null, updatedHoursAgo = 1): CleanPost => ({ id, status, updated_at: ago(updatedHoursAgo), video_asset_id: v, voiceover_asset_id: a, slide_asset_ids: [] });
const job = (content_id: string, status: string, hoursAgo: number): CleanJob => ({ content_id, status, published_at: status === "published" ? ago(hoursAgo) : null, updated_at: ago(hoursAgo) });

const plan = (assets: CleanAsset[], posts: CleanPost[], jobs: CleanJob[] = [], publishedDays: number | null = null, keep = new Set<string>()) =>
  planCleanup({ assets, posts, jobs, keep, settings: { auto: false, publishedDays }, now: NOW });

describe("isAppVideoOrVoice", () => {
  it("takes the app's finished videos and voiceovers only", () => {
    expect(isAppVideoOrVoice(video(1))).toBe(true);
    expect(isAppVideoOrVoice(voice(1))).toBe(true);
    expect(isAppVideoOrVoice(video(1, { uploaded_by: "owner" }))).toBe(false);
    expect(isAppVideoOrVoice(video(1, { tags: [], title: "my-holiday.mp4" }))).toBe(false);
    expect(isAppVideoOrVoice(video(1, { tags: ["generated-video", "brand-kit"] }))).toBe(false);
  });
});

describe("planCleanup", () => {
  it("removes earlier builds no post uses, but not one just made", () => {
    const p = plan([video(1), video(2), video(3, { created_at: ago(1) })], [post("p1", "approved", "v2")]);
    expect(p.earlier.assets.map((a) => a.id)).toEqual(["v1"]);
    expect(p.earlier.bytes).toBe(20 * 1048576);
  });

  it("never removes what a post waiting to go out uses, or what the brand kit or a campaign keeps", () => {
    const p = plan([video(1), video(2), video(3)], [post("p1", "approved", "v1"), post("p2", "ready_for_approval", "v2")], [], 7, new Set(["v3"]));
    expect(p.earlier.assets).toHaveLength(0);
    expect(p.rejected.assets).toHaveLength(0);
    expect(p.published.assets).toHaveLength(0);
  });

  it("removes a rejected post's files only after the grace days", () => {
    const p = plan([video(1), voice(1), video(2)], [post("p1", "rejected", "v1", "a1", 8 * 24), post("p2", "rejected", "v2", null, 2 * 24)]);
    expect(p.rejected.assets.map((a) => a.id).sort()).toEqual(["a1", "v1"]);
    expect(p.rejected.posts).toEqual(["p1"]);
  });

  it("keeps a file a rejected post shares with a live post", () => {
    const p = plan([video(1)], [post("p1", "rejected", "v1", null, 30 * 24), post("p2", "approved", "v1")]);
    expect(p.rejected.assets).toHaveLength(0);
  });

  it("keeps published posts' files unless the owner chose a number of days", () => {
    const posts = [post("p1", "published", "v1", "a1")];
    const jobs = [job("p1", "published", 40 * 24), job("p1", "published", 39 * 24)];
    expect(plan([video(1), voice(1)], posts, jobs, null).published.assets).toHaveLength(0);
    expect(plan([video(1), voice(1)], posts, jobs, 30).published.assets.map((a) => a.id).sort()).toEqual(["a1", "v1"]);
    expect(plan([video(1), voice(1)], posts, jobs, 90).published.assets).toHaveLength(0);
  });

  it("keeps a published post's video while any channel failed or is still scheduled", () => {
    const failed = [job("p1", "published", 40 * 24), job("p1", "failed", 40 * 24)];
    const queued = [job("p1", "published", 40 * 24), job("p1", "queued", 1)];
    expect(plan([video(1)], [post("p1", "published", "v1")], failed, 7).published.assets).toHaveLength(0);
    expect(plan([video(1)], [post("p1", "published", "v1")], queued, 7).published.assets).toHaveLength(0);
    expect(plan([video(1)], [post("p1", "published", "v1")], [], 7).published.assets).toHaveLength(0);
  });

  it("counts from the last channel that went out", () => {
    const jobs = [job("p1", "published", 40 * 24), job("p1", "published", 3 * 24)];
    expect(plan([video(1)], [post("p1", "published", "v1")], jobs, 7).published.assets).toHaveLength(0);
  });
});

describe("settings and sizes", () => {
  it("accepts only the offered day choices", () => {
    expect(parseCleanupSettings({ auto: true, publishedDays: 30 })).toEqual({ auto: true, publishedDays: 30 });
    expect(parseCleanupSettings({ auto: "yes", publishedDays: 5 })).toEqual({ auto: false, publishedDays: null });
    expect(parseCleanupSettings(null)).toEqual({ auto: false, publishedDays: null });
  });

  it("writes sizes in MB or GB", () => {
    expect(mbText(0)).toBe("0 MB");
    expect(mbText(1500 * 1048576)).toBe("1.5 GB");
    expect(mbText(20.44 * 1048576)).toBe("20.4 MB");
  });
});
