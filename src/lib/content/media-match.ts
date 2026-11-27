import { isSystemMade } from "@/lib/media/system-media";
import type { Category } from "./templates";

// Chooses visuals for a post written without AI. An AI-written post has its
// media picked by the scriptwriter; a ready-made post has no one to pick for it,
// so this matches the owner's own media library against the post's words —
// tags first, then titles and descriptions. Deterministic, and it never guesses:
// media that does not match anything is left out.

export type MediaRef = { id: string; kind: string; title: string; description: string | null; tags: string[] };
export type MatchPost = { title: string; hook?: string; script?: string; hashtags: string[]; category: Category };

// Everyday subjects for each topic, so "AI" posts can use a laptop clip even
// when the script never says "laptop".
const TOPIC_WORDS: Record<Category, string[]> = {
  ai: ["ai", "tech", "technology", "laptop", "computer", "code", "coding", "automation", "robot", "office", "work", "desk", "screen", "phone", "app", "typing", "software"],
  nri: ["singapore", "india", "indian", "family", "home", "travel", "airport", "festival", "food", "city", "abroad", "nri", "flight", "passport", "money", "skyline", "street"],
  general: [],
};

const STOP = new Set(["the", "and", "for", "with", "that", "this", "your", "you", "are", "how", "why", "what", "when", "from", "into", "one", "not", "can", "will", "have", "has", "but", "all", "any", "get", "out", "use", "its", "our", "about", "before", "after", "more", "most", "than", "them", "they", "then", "here", "there"]);
const words = (text: string): string[] =>
  text
    .toLowerCase()
    // Marks (\p{M}) are kept: Hindi vowel signs are marks, not letters.
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w));

// How well one media item fits a post. Tags are the owner's own labels, so they
// count most; a topic word counts least.
export function mediaScore(post: MatchPost, media: MediaRef): number {
  const specific = new Set([...words(post.title), ...words(post.hook ?? ""), ...post.hashtags.flatMap((h) => words(h))]);
  const body = new Set(words(post.script ?? ""));
  const topic = new Set(TOPIC_WORDS[post.category]);
  let score = 0;
  for (const tag of new Set(media.tags.flatMap((t) => words(t)))) score += specific.has(tag) ? 6 : body.has(tag) ? 3 : topic.has(tag) ? 2 : 0;
  for (const word of new Set(words(media.title))) score += specific.has(word) ? 3 : body.has(word) ? 1.5 : topic.has(word) ? 1 : 0;
  for (const word of new Set(words(media.description ?? ""))) score += specific.has(word) ? 1 : topic.has(word) ? 0.5 : 0;
  return score;
}

// The best-fitting images and clips for a post, best first. Items in `exclude`
// (the logo, watermark, cover and avatar) are never used as scene visuals.
export function matchMedia(post: MatchPost, media: MediaRef[], opts: { max?: number; exclude?: (string | null | undefined)[] } = {}): string[] {
  const excluded = new Set((opts.exclude ?? []).filter((id): id is string => typeof id === "string"));
  return media
    // Slide images and videos the system made itself are not visuals for another post.
    // Reference pictures (New post) guide one post's writing; they are never picked for videos.
    .filter((m) => (m.kind === "image" || m.kind === "video") && !excluded.has(m.id) && !isSystemMade(m.tags) && !(m.tags ?? []).includes("reference"))
    .map((m, index) => ({ id: m.id, index, score: mediaScore(post, m) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, opts.max ?? 4))
    .map((m) => m.id);
}

// Visuals for a post of a campaign the owner gave its own media: the
// campaign's pieces come first (best fit by words; when none fits, the one
// used least so far in this campaign, so every piece gets used), then the
// rest of the library fills up to `max`. `usage` counts how often each
// campaign piece was given out and is updated.
export function pickCampaignMedia(
  post: MatchPost,
  campaignMedia: MediaRef[],
  library: MediaRef[],
  usage: Map<string, number>,
  opts: { max?: number; exclude?: (string | null | undefined)[] } = {},
): string[] {
  const max = Math.max(0, opts.max ?? 3);
  const excluded = new Set((opts.exclude ?? []).filter((id): id is string => typeof id === "string"));
  const usable = campaignMedia.filter((m) => (m.kind === "image" || m.kind === "video") && !excluded.has(m.id) && !isSystemMade(m.tags) && !(m.tags ?? []).includes("reference"));
  let chosen = matchMedia(post, usable, { max, exclude: opts.exclude });
  if (chosen.length === 0 && usable.length > 0 && max > 0) {
    const least = usable.map((m, index) => ({ id: m.id, index, used: usage.get(m.id) ?? 0 })).sort((a, b) => a.used - b.used || a.index - b.index)[0];
    chosen = [least.id];
  }
  for (const id of chosen) usage.set(id, (usage.get(id) ?? 0) + 1);
  const own = new Set([...usable.map((m) => m.id), ...chosen]);
  const rest = matchMedia(post, library.filter((m) => !own.has(m.id)), { max: max - chosen.length, exclude: opts.exclude });
  return [...chosen, ...rest];
}
