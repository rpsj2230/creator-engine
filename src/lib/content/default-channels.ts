// The channels every post goes to unless the owner ticks others on the post,
// and what each channel can take. Pure.

import type { SocialPlatform } from "@/lib/social/core";

// Post platforms are stored by their labels ("YouTube", "Instagram", ...).
export const DEFAULT_CHANNELS = ["YouTube", "Instagram", "Facebook"];
export const DEFAULT_CHANNELS_ACTION = "brand.default_channels";
// Channels the app can publish to by itself (WhatsApp is posted by hand).
export const PUBLISHABLE_LABELS = ["YouTube", "Instagram", "Facebook", "LinkedIn"];

export function parseDefaultChannels(raw: unknown): string[] | null {
  const list = (raw as { channels?: unknown } | null)?.channels;
  if (!Array.isArray(list)) return null;
  const clean = list.filter((x): x is string => typeof x === "string" && PUBLISHABLE_LABELS.includes(x));
  return clean;
}

// A post with no channels of its own goes to the brand's defaults.
export const effectiveChannels = (own: string[] | null | undefined, defaults: string[]): string[] => (own && own.length > 0 ? own : defaults);

// What each channel takes, as the app publishes to it.
export const CHANNEL_FORMATS: Record<SocialPlatform, { video: boolean; maxImages: number; says: string }> = {
  youtube: { video: true, maxImages: 0, says: "videos only (vertical ones become Shorts); YouTube's API does not post images" },
  instagram: { video: true, maxImages: 10, says: "videos as Reels; one image, or a carousel of 2 to 10 images" },
  facebook: { video: true, maxImages: 50, says: "videos on the Page; one photo, or one post of several photos" },
  linkedin: { video: true, maxImages: 20, says: "videos; one image, or one post of 2 to 20 images" },
};

// Which channels can take this post as it is: a post of slide images cannot
// go to YouTube without a video, and Instagram takes at most ten images.
export function channelsThatTake(platforms: SocialPlatform[], post: { hasVideo: boolean; slideCount: number; asSlides: boolean }): { ok: SocialPlatform[]; skipped: { platform: SocialPlatform; reason: string }[] } {
  const ok: SocialPlatform[] = [];
  const skipped: { platform: SocialPlatform; reason: string }[] = [];
  for (const platform of platforms) {
    const takes = CHANNEL_FORMATS[platform];
    const usesSlides = post.asSlides && platform !== "youtube";
    if (!usesSlides && !post.hasVideo) {
      skipped.push({ platform, reason: platform === "youtube" ? "YouTube takes videos only, and this post has no video" : "this post has no video yet" });
    } else if (usesSlides && post.slideCount > takes.maxImages) {
      skipped.push({ platform, reason: `it takes at most ${takes.maxImages} images and this post has ${post.slideCount}` });
    } else {
      ok.push(platform);
    }
  }
  return { ok, skipped };
}
