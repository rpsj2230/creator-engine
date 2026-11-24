import { describe, expect, it } from "vitest";
import { channelsThatTake, DEFAULT_CHANNELS, effectiveChannels, parseDefaultChannels } from "@/lib/content/default-channels";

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
  });

  it("send a video post everywhere", () => {
    expect(channelsThatTake(["youtube", "instagram", "facebook", "linkedin"], { hasVideo: true, slideCount: 0, asSlides: false }).ok).toHaveLength(4);
  });
});
