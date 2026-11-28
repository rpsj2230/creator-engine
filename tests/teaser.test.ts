import { describe, expect, it } from "vitest";
import { TEASER_END_SECONDS, TEASER_MAX_SECONDS, TEASER_TAG, TEASER_VIDEO_Y, teaserArgs, teaserAss, teaserLength, teaserOf, teaserTitleLines } from "@/lib/media/teaser";
import { partsFor } from "@/lib/content/default-channels";
import { SYSTEM_TAGS } from "@/lib/media/system-media";

describe("Instagram teaser of a long YouTube video", () => {
  it("runs to the last scene that ends between 25 and 55 seconds", () => {
    expect(teaserLength(420, [8, 20, 33, 47, 52, 61, 90])).toBe(52);
    expect(teaserLength(420, [70, 90])).toBe(TEASER_MAX_SECONDS);
    expect(teaserLength(420, [10, 22])).toBe(TEASER_MAX_SECONDS);
    expect(teaserLength(40, [10, 30])).toBe(40);
    expect(teaserLength(0, [])).toBe(0);
  });

  it("fits the title in three lines, shortened with … when longer", () => {
    expect(teaserTitleLines("RAG explained: how AI answers from your own documents")).toEqual(["RAG explained: how", "AI answers from", "your own documents"]);
    const long = teaserTitleLines("One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen");
    expect(long).toHaveLength(3);
    expect(long[2].endsWith("…")).toBe(true);
  });

  it("shows the title, where the full video is, and a closing call for the last seconds", () => {
    const ass = teaserAss({ title: "RAG explained", seconds: 52, accent: "#38bdf8" });
    expect(ass).toContain("NEW ON YOUTUBE");
    expect(ass).toContain("RAG explained");
    expect(ass).toContain("FULL VIDEO ON");
    expect(ass).toContain("WATCH THE FULL VIDEO ON YOUTUBE");
    expect(ass).toContain("LINK IN BIO");
    const endCard = ass.split("\n").filter((l) => l.includes("WATCH THE FULL VIDEO"));
    expect(endCard[0]).toContain(`0:00:${String(52 - TEASER_END_SECONDS).padStart(2, "0")}.00,0:00:52.00`);
  });

  it("frames the landscape video full width over a blurred fill, cut and faded at the teaser's end", () => {
    const args = teaserArgs({ input: "long.mp4", assPath: "t.ass", fontsDir: "/fonts", seconds: 52, output: "teaser.mp4" });
    expect(args.slice(args.indexOf("-t"), args.indexOf("-t") + 4)).toEqual(["-t", "52.00", "-i", "long.mp4"]);
    const filter = args[args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("crop=1080:1920");
    expect(filter).toContain("gblur");
    expect(filter).toContain(`overlay=0:${TEASER_VIDEO_Y}`);
    expect(filter).toContain("ass=t.ass:fontsdir=/fonts");
    expect(filter).toContain("fade=t=out:st=51.40");
    expect(filter).toContain("afade=t=out:st=51.40");
    expect(args[args.length - 1]).toBe("teaser.mp4");
  });

  it("lets Instagram take a long video (its teaser goes), and keeps teasers out of the clip library", () => {
    expect(partsFor("instagram", { hasVideo: true, slideCount: 0, asSlides: false, wide: true })).toEqual({ slides: false, video: true });
    expect(SYSTEM_TAGS).toContain(TEASER_TAG);
    expect(teaserOf("abc")).toBe("teaser-of:abc");
  });
});
