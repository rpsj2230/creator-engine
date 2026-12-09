// Files the system made itself (slide images it drew, videos it built, the
// Brand Kit's logo versions) sit in the same library as the owner's own photos
// and clips. They are told apart by these tags, so they are never offered as a
// scene visual for another post and never wait for a description.
export const VIDEO_TAG = "generated-video";
// A video's cover; the second tag names the post it belongs to.
export const COVER_TAG = "video-cover";
export const coverOf = (contentId: string): string => `cover-of:${contentId}`;
// An Instagram Story part of a longer video (story-cuts.ts).
// A long video's vertical Instagram teaser (teaser.ts).
// A light copy of a finished video for watching in the app (about 3 MB).
export const PREVIEW_TAG = "video-preview";
export const previewOf = (contentId: string): string => `preview-of:${contentId}`;
// The owner's presenter clips and the worker's files for them (presenter-core.ts).
export const PRESENTER_MEDIA_TAG = "presenter";
export const SYSTEM_TAGS = ["generated-slide", VIDEO_TAG, COVER_TAG, "brand-kit", "story-part", "instagram-teaser", PREVIEW_TAG, PRESENTER_MEDIA_TAG];

export const isSystemMade = (tags: readonly string[] | null | undefined): boolean => (tags ?? []).some((t) => SYSTEM_TAGS.includes(t));
