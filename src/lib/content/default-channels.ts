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

// Whether a carousel's own video also goes out beside its slides on the
// channels that take both (Instagram, Facebook, LinkedIn). On unless the
// owner turned it off in Settings; it is saved with the default channels.
export function parseCarouselVideo(raw: unknown): boolean {
  return (raw as { carouselVideo?: unknown } | null)?.carouselVideo !== false;
}

// Whether approving a post also schedules it. Off unless the owner turns it
// on in Settings: approving locks the words, and the owner schedules the post
// after seeing its finished video and slides. (An earlier setting,
// "autoSchedule", was on by default; it is no longer read.)
// Whether each Instagram post is also shared to the Story (on by default).
export function parseInstagramStory(raw: unknown): boolean {
  return (raw as { instagramStory?: unknown } | null)?.instagramStory !== false;
}

export function parseAutoSchedule(raw: unknown): boolean {
  return (raw as { scheduleOnApprove?: unknown } | null)?.scheduleOnApprove === true;
}

export type PostShape = {
  // The post has a finished video, or one is being made.
  hasVideo: boolean;
  slideCount: number;
  // The post is published as its slide images (a carousel or image post).
  asSlides: boolean;
  // A long, landscape video (YouTube, Facebook, LinkedIn; Instagram takes vertical videos).
  wide?: boolean;
  // A carousel whose video is also posted beside its slides.
  alsoVideo?: boolean;
};

// What one channel is sent: the slide images, the video, or both as two posts.
// YouTube takes only the video. A channel that cannot take that many images
// gets the video instead, when there is one.
export function partsFor(platform: SocialPlatform, post: PostShape): { slides: boolean; video: boolean } {
  const takes = CHANNEL_FORMATS[platform];
  const slides = post.asSlides && post.slideCount > 0 && post.slideCount <= takes.maxImages;
  const video = post.hasVideo && (!slides || Boolean(post.alsoVideo)) && !(post.wide && platform === "instagram");
  return { slides, video };
}

// Which channels can take this post as it is, and why the others cannot.
export function channelsThatTake(platforms: SocialPlatform[], post: PostShape): { ok: SocialPlatform[]; skipped: { platform: SocialPlatform; reason: string }[] } {
  const ok: SocialPlatform[] = [];
  const skipped: { platform: SocialPlatform; reason: string }[] = [];
  for (const platform of platforms) {
    const parts = partsFor(platform, post);
    if (parts.slides || parts.video) {
      ok.push(platform);
      continue;
    }
    const max = CHANNEL_FORMATS[platform].maxImages;
    const reason =
      post.wide && platform === "instagram"
        ? "Instagram takes vertical videos; a long landscape video goes to YouTube, Facebook and LinkedIn"
        : platform === "youtube"
        ? "YouTube takes videos only, and this post has no video"
        : post.asSlides && post.slideCount > max
          ? `it takes at most ${max} images and this post has ${post.slideCount}`
          : "this post has no video yet";
    skipped.push({ platform, reason });
  }
  return { ok, skipped };
}
