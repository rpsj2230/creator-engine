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
