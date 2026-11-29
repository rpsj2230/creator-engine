import { describe, expect, it } from "vitest";
import { byShape, parsePexels, parsePexelsVideos, parsePixabay, pexelsSearchUrl, pexelsVideoSearchUrl, pixabaySearchUrl, type StockVideo } from "@/lib/media/stock";

// Long YouTube videos are landscape: their clips and photos are searched wide.
describe("stock search by the frame's shape", () => {
  it("asks for portrait for Shorts and landscape for long videos", () => {
    expect(pexelsVideoSearchUrl("singapore mrt")).toContain("orientation=portrait");
    expect(pexelsVideoSearchUrl("singapore mrt", true)).toContain("orientation=landscape");
    expect(pexelsSearchUrl("office", true)).toContain("orientation=landscape");
    expect(pixabaySearchUrl("office", "k")).toContain("orientation=vertical");
    expect(pixabaySearchUrl("office", "k", true)).toContain("orientation=horizontal");
  });

  it("keeps only files of the frame's shape from Pexels, the sharpest small one", () => {
    const json = {
      videos: [
        {
          id: 1,
          duration: 9,
          user: { name: "A" },
          video_files: [
            { link: "https://videos.pexels.com/v/1-tall.mp4", width: 1080, height: 1920, file_type: "video/mp4" },
            { link: "https://videos.pexels.com/v/1-wide-hd.mp4", width: 1920, height: 1080, file_type: "video/mp4" },
            { link: "https://videos.pexels.com/v/1-wide-4k.mp4", width: 3840, height: 2160, file_type: "video/mp4" },
          ],
        },
      ],
    };
    expect(parsePexelsVideos(json)[0].url).toContain("1-tall");
    expect(parsePexelsVideos(json, true)[0].url).toContain("1-wide-hd");
  });

  it("puts clips of the right shape first", () => {
    const v = (id: string, width: number, height: number): StockVideo => ({ id, url: "", width, height, seconds: 5, credit: "" });
    const list = [v("tall", 1080, 1920), v("wide", 1920, 1080)];
    expect(byShape(list).map((x) => x.id)).toEqual(["tall", "wide"]);
    expect(byShape(list, true).map((x) => x.id)).toEqual(["wide", "tall"]);
  });

  it("uses the whole Pexels photo and wide Pixabay photos for a wide frame", () => {
    const pexels = { photos: [{ id: 2, src: { portrait: "https://images.pexels.com/p-portrait.jpg", large2x: "https://images.pexels.com/p-large.jpg" } }] };
    expect(parsePexels(pexels)[0].url).toContain("p-portrait");
    expect(parsePexels(pexels, true)[0].url).toContain("p-large");
    const pixabay = { hits: [{ id: 3, largeImageURL: "https://pixabay.com/get/wide.jpg", imageWidth: 1920, imageHeight: 1080 }] };
    expect(parsePixabay(pixabay)).toHaveLength(0);
    expect(parsePixabay(pixabay, true)).toHaveLength(1);
  });
});

// Coverr's free (Demo) tier: no premium or AI-made clips, a credit line when
// one is used, and Coverr told about each clip used.
describe("Coverr clips on the free tier", () => {
  it("asks for free, real clips and leaves out premium and AI-made ones", async () => {
    const { coverrVideoSearchUrl, parseCoverrVideos, COVERR_FILTER } = await import("@/lib/media/stock");
    expect(decodeURIComponent(coverrVideoSearchUrl("city"))).toContain(`filter=${COVERR_FILTER}`);
    expect(coverrVideoSearchUrl("city", { filter: false })).not.toContain("filter=");
    const url = (id: string) => `https://storage.coverr.co/videos/${id}/download?token=t`;
    const found = parseCoverrVideos({
      hits: [
        { id: "free1", duration: 8, is_vertical: true, urls: { mp4_download: url("free1") }, user: { name: "Jane Doe" } },
        { id: "prem", duration: 8, is_premium: true, urls: { mp4_download: url("prem") } },
        { id: "ai", duration: 8, is_ai_generated: true, urls: { mp4_download: url("ai") } },
      ],
    });
    expect(found.map((v) => v.id)).toEqual(["coverr-video:free1"]);
    expect(found[0].credit).toBe("Video by Jane Doe on Coverr (coverr.co)");
  });

  it("credits Coverr in the caption only when a clip of theirs is used", async () => {
    const { coverrCaptionLine } = await import("@/lib/media/stock");
    expect(coverrCaptionLine(["Video by A on Pixabay", ""])).toBe("");
    expect(coverrCaptionLine(["Video by Jane Doe on Coverr (coverr.co)", "Video by Jane Doe on Coverr (coverr.co)", "Video on Coverr (coverr.co)"])).toBe("Stock footage: Jane Doe on Coverr (coverr.co)");
    expect(coverrCaptionLine(["Video on Coverr (coverr.co)"])).toBe("Stock footage: Coverr (coverr.co)");
  });

  it("tells Coverr about a used clip, and keeps each answer for its day only", async () => {
    const { coverrDownloadUrl, coverrCacheDay } = await import("@/lib/media/stock");
    expect(coverrDownloadUrl("coverr-video:S1YbPl1NfI")).toBe("https://api.coverr.co/videos/S1YbPl1NfI/stats/downloads");
    expect(coverrDownloadUrl("pixabay-video:1")).toBeNull();
    expect(coverrCacheDay(new Date("2026-11-29T23:59:00Z"))).toBe("2026-11-29");
  });
});
