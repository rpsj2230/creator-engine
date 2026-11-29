import { describe, expect, it } from "vitest";
import { clipsToAvoid, clipTags, clipUseFrom, libraryClips, matchLibrary, type ClipRow, type ClipUse } from "@/lib/media/clip-library-core";

const use = (id: string, over: Partial<ClipUse> = {}): ClipUse => ({
  clipId: id, source: "pixabay", url: `https://cdn.pixabay.com/video/${id}.mp4`, width: 1080, height: 1920, seconds: 12, credit: "Video on Pixabay",
  about: "singapore, mrt, train, commuters https://pixabay.com/videos/singapore-mrt-train-12345/", query: "singapore mrt train", sentence: "Every morning the MRT is packed.", topic: "Singapore life", ...over,
});
const row = (contentId: string, at: string, u: ClipUse): ClipRow => ({ contentId, at, use: u });

describe("the stock clip library", () => {
  it("labels a clip with the library's tags, the search and the topic", () => {
    const tags = clipTags(use("a"));
    expect(tags).toEqual(expect.arrayContaining(["singapore", "mrt", "train", "commuters", "life"]));
    expect(tags).not.toContain("https");
    expect(tags).not.toContain("12345");
  });

  it("keeps only real library clips, and no lasting address for Coverr", () => {
    expect(clipUseFrom({ id: "pixabay-video:99", source: "pixabay", url: "https://cdn.pixabay.com/v.mp4", width: 1920, height: 1080, seconds: 8, credit: "c", about: "a", query: "q" }, { sentence: "s", topic: "t" })?.clipId).toBe("pixabay-video:99");
    expect(clipUseFrom({ id: "coverr-video:Ab12", source: "coverr", url: "https://storage.coverr.co/x?token=1" }, { sentence: "", topic: "" })?.url).toBe("");
    expect(clipUseFrom({ id: "own:1", source: "pixabay", url: "https://x" }, { sentence: "", topic: "" })).toBeNull();
    expect(clipUseFrom(null, { sentence: "", topic: "" })).toBeNull();
  });

  it("holds only clips of kept posts, not blocked, used in the last six months", () => {
    const now = new Date("2026-11-29T00:00:00Z");
    const rows = [
      row("kept", "2026-11-20T00:00:00Z", use("a")),
      row("kept", "2026-11-20T00:00:00Z", use("b")),
      row("rejected", "2026-11-21T00:00:00Z", use("c")),
      row("old", "2026-03-01T00:00:00Z", use("d")),
      row("kept2", "2026-11-25T00:00:00Z", use("a")),
    ];
    const lib = libraryClips(rows, { kept: new Set(["kept", "kept2", "old"]), blocked: new Set(["b"]), now });
    expect(lib.map((c) => c.clipId)).toEqual(["a"]);
    expect(lib[0].uses).toBe(2);
    expect(lib[0].lastUsed).toBe("2026-11-25T00:00:00Z");
  });

  it("never offers a clip from either of the last two videos, nor a blocked one", () => {
    const rows = [
      row("p1", "2026-11-20T00:00:00Z", use("x")),
      row("p2", "2026-11-22T00:00:00Z", use("y")),
      row("p3", "2026-11-24T00:00:00Z", use("z")),
      row("now", "2026-11-25T00:00:00Z", use("w")),
    ];
    const avoid = clipsToAvoid(rows, { blocked: new Set(["b"]), contentId: "now" });
    expect(avoid.sort()).toEqual(["b", "y", "z"]);
  });

  it("offers saved clips that suit a search, best first, at most three", () => {
    const lib = libraryClips([row("k", "2026-11-20T00:00:00Z", use("a")), row("k", "2026-11-20T00:00:00Z", use("b", { about: "office, laptop, typing", query: "typing on laptop" }))], { kept: new Set(["k"]), blocked: new Set(), now: new Date("2026-11-29T00:00:00Z") });
    expect(matchLibrary(lib, "singapore mrt train crowd").map((v) => v.id)).toEqual(["a"]);
    expect(matchLibrary(lib, "laptop typing").map((v) => v.id)).toEqual(["b"]);
    expect(matchLibrary(lib, "hawker centre food")).toEqual([]);
    expect(matchLibrary(lib, "singapore mrt train", new Set(["a"]))).toEqual([]);
    // A long video takes only wide clips.
    expect(matchLibrary(lib, "singapore mrt train", new Set(), true)).toEqual([]);
  });
});
