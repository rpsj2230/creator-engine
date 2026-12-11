import { describe, expect, it } from "vitest";
import { addPhoto, DEFAULT_PRESENTER, nextPhotoToPrepare, parseFace, parsePresenter, readyPhotos, withPhotoChange } from "@/lib/media/presenter-core";
import { isAppVideoOrVoice, planCleanup, type CleanAsset } from "@/lib/storage/cleanup-core";

// The pictures of the owner made for covers (scripts/presenter/presenter.py
// prepare --still and photo): what the worker reports, how a photo from the
// drop folder (supabase/one-off/presenter-from-storage.sql) is saved, and that
// the storage clean-up leaves the files alone.

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("where the face is, as presenter.py prints it", () => {
  // The shapes of `still_face` and `cutout_face` in the result line (numbers
  // made up): passed by the worker to presenter-complete unchanged.
  const still = { x: 0.4463, y: 0.2809, size: 0.1685, width: 1080, height: 1920 };
  const cutout = { x: 0.4463, y: 0.5052, size: 0.3537, width: 1080, height: 915, cutLeft: true, cutRight: true };
  const photo = { x: 0.52, y: 0.31, size: 0.12, width: 1215, height: 2160 };

  it("is read as it is", () => {
    expect(parseFace(still)).toEqual(still);
    expect(parseFace(cutout)).toEqual(cutout);
    expect(parseFace(photo)).toEqual(photo);
  });

  it("keeps a side of the cut-out only when the frame cuts the body there", () => {
    const leftOnly = parseFace({ ...cutout, cutRight: undefined });
    expect(leftOnly?.cutLeft).toBe(true);
    expect(leftOnly).not.toHaveProperty("cutRight");
    expect(parseFace(still)).not.toHaveProperty("cutLeft");
  });

  it("refuses what the worker never sends", () => {
    expect(parseFace(null)).toBeNull();
    expect(parseFace({ ...still, x: 1.2 })).toBeNull();
    expect(parseFace({ ...still, width: 1080.5 })).toBeNull();
    // presenter.py refuses a face under 3% of the height itself.
    expect(parseFace({ ...still, size: 0.01 })).toBeNull();
  });
});

describe("a photo saved by the drop-folder SQL file", () => {
  // The object the SQL file builds (new_photos), as JSON.
  const fromSql = {
    id: ID(7).toUpperCase(),
    label: "Photo one",
    status: "waiting",
    stillAssetId: null,
    stillFace: null,
    cutoutAssetId: null,
    cutoutFace: null,
    error: null,
    claimedAt: null,
    tries: 0,
    preparedAt: null,
    lastUsedAt: null,
    paused: false,
  };
  // As the SQL file leaves a presenter saved on 9 December: the old covers choice.
  const saved = { enabled: true, consent: true, scope: "all", voiceScope: "all", corner: "lower_left", covers: "half", looks: [], photos: [fromSql] };

  it("is what addPhoto makes, waiting for the worker", () => {
    const p = parsePresenter(saved);
    expect(p.photos).toEqual(addPhoto(DEFAULT_PRESENTER, { id: ID(7), label: "Photo one" }).photos);
    expect(nextPhotoToPrepare(p)?.id).toBe(ID(7));
    expect(p.coverShare).toBe(80);
  });

  it("is ready for covers once the worker reports the photo and its face", () => {
    const p = parsePresenter(saved);
    const face = { x: 0.5, y: 0.3, size: 0.15, width: 1440, height: 2160 };
    const done = parsePresenter(withPhotoChange(p, ID(7), { status: "ready", stillAssetId: ID(8), stillFace: face, cutoutAssetId: ID(9), cutoutFace: { ...face, width: 1300, height: 1100, cutLeft: true }, error: null }));
    expect(readyPhotos(done).map((x) => x.id)).toEqual([ID(7)]);
    expect(done.photos[0].cutoutFace?.cutLeft).toBe(true);
    expect(nextPhotoToPrepare(done)).toBeNull();
  });
});

describe("the storage clean-up and the cover pictures", () => {
  const NOW = Date.parse("2026-12-11T12:00:00Z");
  const old = new Date(NOW - 60 * 86_400_000).toISOString();
  const file = (id: string, title: string, kind: string, extra: Partial<CleanAsset> = {}): CleanAsset => ({
    id,
    kind,
    title,
    size_bytes: 300_000,
    tags: ["presenter", `look:${ID(1)}`],
    created_at: old,
    uploaded_by: null,
    storage_path: `brand/${id}`,
    storage_target_id: "b2",
    ...extra,
  });
  const files = [
    file("still", `presenter-still-${ID(1)}.jpg`, "image"),
    file("cutout", `presenter-cutout-${ID(1)}.png`, "image"),
    file("photo-still", `presenter-photo-${ID(2)}.jpg`, "image", { tags: ["presenter", `photo:${ID(2)}`] }),
    file("photo-cutout", `presenter-photo-cutout-${ID(2)}.png`, "image", { tags: ["presenter", `photo:${ID(2)}`] }),
    // The owner's own photo, from the drop folder.
    file("photo", "Photo one", "image", { tags: ["presenter"], uploaded_by: ID(3) }),
  ];

  it("never chooses them, used or not", () => {
    for (const f of files) expect(isAppVideoOrVoice(f)).toBe(false);
    const plan = planCleanup({ assets: files, posts: [], jobs: [], keep: new Set(), settings: { auto: true, publishedDays: 7 }, now: NOW });
    expect(plan.earlier.assets).toHaveLength(0);
    expect(plan.rejected.assets).toHaveLength(0);
    expect(plan.published.assets).toHaveLength(0);
  });
});
