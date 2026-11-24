import { describe, expect, it } from "vitest";
import { channelsThatTake, DEFAULT_CHANNELS, effectiveChannels, parseCarouselVideo, parseDefaultChannels, partsFor } from "@/lib/content/default-channels";
import { postLinks, slidesSentId, SLIDES_SENT } from "@/lib/social/core";

describe("the channels a post goes to", () => {
  it("are the brand's defaults when the post has none of its own", () => {
    expect(DEFAULT_CHANNELS).toEqual(["YouTube", "Instagram", "Facebook"]);
    expect(effectiveChannels([], DEFAULT_CHANNELS)).toEqual(["YouTube", "Instagram", "Facebook"]);
    expect(effectiveChannels(null, ["LinkedIn"])).toEqual(["LinkedIn"]);
    expect(effectiveChannels(["Instagram"], DEFAULT_CHANNELS)).toEqual(["Instagram"]);
    // Only channels the app can publish to are kept from a saved choice.
    expect(parseDefaultChannels({ channels: ["YouTube", "WhatsApp", "LinkedIn", 5] })).toEqual(["YouTube", "LinkedIn"]);
    expect(parseDefaultChannels(null)).toBeNull();
  });

  it("send a carousel's slides to Instagram and Facebook, and skip YouTube without a video", () => {
    const carousel = channelsThatTake(["youtube", "instagram", "facebook"], { hasVideo: false, slideCount: 7, asSlides: true });
    expect(carousel.ok).toEqual(["instagram", "facebook"]);
    expect(carousel.skipped).toEqual([{ platform: "youtube", reason: "YouTube takes videos only, and this post has no video" }]);
  });

  it("send a carousel's video to YouTube when it has one too", () => {
    expect(channelsThatTake(["youtube", "instagram"], { hasVideo: true, slideCount: 7, asSlides: true }).ok).toEqual(["youtube", "instagram"]);
  });

  it("keep Instagram to ten images, LinkedIn to twenty", () => {
    const big = channelsThatTake(["instagram", "facebook", "linkedin"], { hasVideo: false, slideCount: 12, asSlides: true });
    expect(big.ok).toEqual(["facebook", "linkedin"]);
    expect(big.skipped[0]).toEqual({ platform: "instagram", reason: "it takes at most 10 images and this post has 12" });
    expect(channelsThatTake(["linkedin"], { hasVideo: false, slideCount: 21, asSlides: true }).skipped[0].reason).toBe("it takes at most 20 images and this post has 21");
  });

  it("send a video post everywhere", () => {
    expect(channelsThatTake(["youtube", "instagram", "facebook", "linkedin"], { hasVideo: true, slideCount: 0, asSlides: false }).ok).toHaveLength(4);
  });
});

describe("a carousel and its video", () => {
  const carousel = { hasVideo: true, slideCount: 7, asSlides: true, alsoVideo: true };

  it("go to YouTube as the video, and to the other channels as two posts", () => {
    expect(partsFor("youtube", carousel)).toEqual({ slides: false, video: true });
    for (const platform of ["instagram", "facebook", "linkedin"] as const) expect(partsFor(platform, carousel)).toEqual({ slides: true, video: true });
  });

  it("send only the slides when the owner turned the extra video off", () => {
    expect(partsFor("instagram", { ...carousel, alsoVideo: false })).toEqual({ slides: true, video: false });
    expect(partsFor("youtube", { ...carousel, alsoVideo: false })).toEqual({ slides: false, video: true });
  });

  it("send the video instead when a channel cannot take that many images", () => {
    expect(partsFor("instagram", { ...carousel, slideCount: 12 })).toEqual({ slides: false, video: true });
    expect(channelsThatTake(["instagram"], { ...carousel, slideCount: 12, alsoVideo: false }).ok).toEqual(["instagram"]);
  });

  it("is switched on unless the owner saved it off", () => {
    expect(parseCarouselVideo(null)).toBe(true);
    expect(parseCarouselVideo({ channels: ["YouTube"] })).toBe(true);
    expect(parseCarouselVideo({ channels: [], carouselVideo: false })).toBe(false);
  });
});

describe("the links of a published channel", () => {
  it("are labelled when a carousel and its video both went out", () => {
    expect(postLinks("instagram", "111 222", "https://www.instagram.com/p/A/\nhttps://www.instagram.com/reel/B/")).toEqual([
      { label: "Open the carousel", url: "https://www.instagram.com/p/A/" },
      { label: "Open the video", url: "https://www.instagram.com/reel/B/" },
    ]);
    expect(postLinks("youtube", "abcdefghijk", null)).toEqual([{ label: "Open the post", url: "https://youtu.be/abcdefghijk" }]);
    // A missing address falls back to one made from the id.
    expect(postLinks("facebook", "1_2 3_4", "\nhttps://www.facebook.com/3_4")).toEqual([
      { label: "Open the carousel", url: "https://www.facebook.com/1_2" },
      { label: "Open the video", url: "https://www.facebook.com/3_4" },
    ]);
  });

  it("remember a carousel already sent, so a retry sends only the video", () => {
    expect(slidesSentId(`${SLIDES_SENT}17890`)).toBe("17890");
    expect(slidesSentId("17890")).toBeNull();
    expect(slidesSentId(SLIDES_SENT)).toBeNull();
    expect(slidesSentId(null)).toBeNull();
  });
});
