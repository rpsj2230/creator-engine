import { describe, expect, it } from "vitest";
import { chooseCopy, copiesIdentical, matchesFile, mirrorOf, mirrorPost } from "@/lib/storage/mirror-core";
import { planCleanup } from "@/lib/storage/cleanup-core";

const file = { size: 25_000_000, md5: "0123456789abcdef0123456789abcdef", sha256: "f".repeat(64) };

describe("two identical copies", () => {
  it("accepts a stored copy only with the same size and MD5", () => {
    expect(matchesFile({ size: file.size, etag: file.md5 }, file)).toEqual({ ok: true, exact: true });
    expect(matchesFile({ size: file.size - 1, etag: file.md5 }, file).ok).toBe(false);
    expect(matchesFile({ size: file.size, etag: "ffffffffffffffffffffffffffffffff" }, file).ok).toBe(false);
    expect(matchesFile(null, file).ok).toBe(false);
  });

  it("keeps the second copy only when both copies are identical to the file", () => {
    const same = { size: file.size, etag: file.md5 };
    expect(copiesIdentical(same, same, file)).toBe(true);
    expect(copiesIdentical(same, { size: file.size, etag: "00000000000000000000000000000000" }, file)).toBe(false);
    expect(copiesIdentical(same, null, file)).toBe(false);
    // Backblaze gives the MD5 on upload: equal fingerprints that are not this file's MD5 are refused.
    const wrong = { size: file.size, etag: "ffffffffffffffffffffffffffffffff" };
    expect(copiesIdentical(wrong, wrong, file)).toBe(false);
    // A copy of a different size is refused even with the same fingerprint.
    expect(copiesIdentical(same, { size: file.size + 1, etag: file.md5 }, file)).toBe(false);
    // Another kind of fingerprint: the two copies must at least agree with each other.
    const other = { size: file.size, etag: "abc-2" };
    expect(copiesIdentical(other, other, file)).toBe(true);
    expect(copiesIdentical(other, { size: file.size, etag: "abd-2" }, file)).toBe(false);
  });

  it("reads the copy whose account has the most free downloads left", () => {
    expect(chooseCopy([{ assetId: "main", targetId: "a", left: 100 }, { assetId: "copy", targetId: "b", left: 900 }])?.assetId).toBe("copy");
    expect(chooseCopy([{ assetId: "main", targetId: "a", left: 500 }, { assetId: "copy", targetId: "b", left: 500 }])?.assetId).toBe("main");
    expect(chooseCopy([])).toBeNull();
  });

  it("removes a leftover second copy once its post is published, never while it waits to go out", () => {
    const now = Date.parse("2026-12-05T00:00:00Z");
    const copy = { id: "m1", kind: "video", title: "mirror-video-post1.mp4", tags: ["video-mirror", mirrorOf("v1"), mirrorPost("post1"), "mirror-kind:video"], size_bytes: 25_000_000, storage_path: "x", storage_target_id: "b", created_at: "2026-12-01T00:00:00Z", uploaded_by: null };
    const post = { id: "post1", status: "approved", updated_at: "2026-12-01T00:00:00Z", video_asset_id: "v1", voiceover_asset_id: null, slide_asset_ids: null };
    const settings = { auto: false, publishedDays: null };
    const waiting = planCleanup({ assets: [copy], posts: [post], jobs: [], keep: new Set(), settings, now });
    expect(waiting.earlier.assets.length + waiting.rejected.assets.length + waiting.published.assets.length).toBe(0);
    const out = planCleanup({ assets: [copy], posts: [{ ...post, status: "published" }], jobs: [], keep: new Set(), settings, now });
    expect(out.earlier.assets.map((a) => a.id)).toEqual(["m1"]);
  });
});

describe("GitHub refusing to start the video maker", () => {
  it("is told from a real failure by the job never running a step", async () => {
    const { refusedByGitHub } = await import("@/lib/worker-dispatch-core");
    const run = { id: 1, status: "completed", conclusion: "failure", created_at: "2026-11-30T04:36:04Z" };
    expect(refusedByGitHub(run, [{ steps: [] }])).toBe(true);
    expect(refusedByGitHub(run, [])).toBe(true);
    expect(refusedByGitHub(run, [{ steps: [{ name: "Set up job" }] }])).toBe(false);
    expect(refusedByGitHub({ ...run, conclusion: "success" }, [{ steps: [] }])).toBe(false);
    expect(refusedByGitHub(null, [])).toBe(false);
  });
});
