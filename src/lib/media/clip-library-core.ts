// The stock clip library: the stock video clips your approved videos used,
// remembered so the best footage builds up and is used again.
//   - Only clips from videos you kept: a post that is scheduled or published.
//     A rejected post's clips never count; a re-made video replaces its list.
//   - A list, not files: each clip is kept as its library id, address and
//     description. Nothing is copied to storage (Coverr also forbids bulk
//     downloads), so it costs no space and no downloads.
//   - Tags: the stock library's own tags and title, the search that found it,
//     the sentence it illustrated and the post's topic.
//   - Tidy: you can block a clip; a clip not used for 180 days drops off; a
//     clip used in either of the last two videos is never used again yet.
// Pure and tested; clip-library.ts reads and writes the records.
import type { StockVideo } from "./stock";

export const CLIP_USED_ACTION = "media.clip_used";
export const CLIP_BLOCK_ACTION = "media.clip_block";
export const CLIP_MAX_AGE_DAYS = 180;
// How many of the latest videos' clips are left out of the next one.
export const CLIP_GAP_POSTS = 2;

// One clip as used in one scene of one video.
export type ClipUse = {
  clipId: string;
  source: "pexels" | "pixabay" | "coverr";
  url: string;
  thumb?: string;
  width: number;
  height: number;
  seconds: number;
  credit: string;
  // The stock library's own words for it (tags, title, page address).
  about: string;
  // The search that found it, the sentence it showed, and the post's topic.
  query: string;
  sentence: string;
  topic: string;
};

export type ClipRow = { contentId: string; at: string; use: ClipUse };

export type LibraryClip = ClipUse & { tags: string[]; uses: number; lastUsed: string; posts: string[] };

const STOP = new Set(["the", "and", "for", "with", "from", "into", "your", "you", "this", "that", "are", "was", "has", "have", "its", "their", "about", "what", "when", "how", "why", "who", "not", "but", "all", "any", "can", "will", "one", "two", "www", "com", "https", "http", "video", "videos", "clip", "stock", "footage", "free", "pixabay", "pexels", "coverr"]);
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/https?:\/\/\S+?(\/[a-z0-9-]+)\/?(\s|$)/g, " $1 ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));

// The words a clip is found by: its library tags and title first, then the
// search, then the post's topic (at most 14).
export function clipTags(use: Pick<ClipUse, "about" | "query" | "topic">): string[] {
  return [...new Set([...words(use.about), ...words(use.query), ...words(use.topic)])].slice(0, 14);
}

// A clip as used in one scene, from what the worker reports. Only real
// library clips (an id and an https address) are kept.
export function clipUseFrom(raw: unknown, scene: { sentence: string; topic: string }): ClipUse | null {
  const c = (raw ?? {}) as Record<string, unknown>;
  const id = typeof c.id === "string" ? c.id : "";
  const url = typeof c.url === "string" ? c.url : "";
  const source = c.source === "pexels" || c.source === "pixabay" || c.source === "coverr" ? c.source : null;
  if (!/^(pexels|pixabay|coverr)-video:[A-Za-z0-9_-]{1,64}$/.test(id) || !source || !/^https:\/\//.test(url)) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  return {
    clipId: id,
    source,
    // A Coverr address carries a token that changes daily: it is fetched again when the clip is used.
    url: source === "coverr" ? "" : url.slice(0, 600),
    thumb: typeof c.thumb === "string" && /^https:\/\//.test(c.thumb) ? c.thumb.slice(0, 600) : undefined,
    width: num(c.width),
    height: num(c.height),
    seconds: num(c.seconds),
    credit: text(c.credit, 160),
    about: text(c.about, 600),
    query: text(c.query, 120),
    sentence: text(scene.sentence, 300),
    topic: text(scene.topic, 80),
  };
}

// The library: every clip from a kept post, used within the last 180 days and
// not blocked, newest first, with every post that used it.
export function libraryClips(rows: ClipRow[], opts: { kept: Set<string>; blocked: Set<string>; now?: Date; titles?: Map<string, string> }): LibraryClip[] {
  const since = (opts.now ?? new Date()).getTime() - CLIP_MAX_AGE_DAYS * 86_400_000;
  const by = new Map<string, LibraryClip>();
  for (const row of [...rows].sort((a, b) => b.at.localeCompare(a.at))) {
    if (!opts.kept.has(row.contentId) || opts.blocked.has(row.use.clipId) || new Date(row.at).getTime() < since) continue;
    const post = opts.titles?.get(row.contentId) ?? row.contentId;
    const seen = by.get(row.use.clipId);
    if (seen) {
      seen.uses += 1;
      if (!seen.posts.includes(post)) seen.posts.push(post);
      seen.tags = [...new Set([...seen.tags, ...clipTags(row.use)])].slice(0, 14);
      continue;
    }
    by.set(row.use.clipId, { ...row.use, tags: clipTags(row.use), uses: 1, lastUsed: row.at, posts: [post] });
  }
  return [...by.values()];
}

// The clips the next video must not use: blocked ones, and every clip of the
// latest videos (other than this one), so no clip shows in two posts in a row.
export function clipsToAvoid(rows: ClipRow[], opts: { blocked: Set<string>; contentId: string; posts?: number }): string[] {
  const latest: string[] = [];
  for (const row of [...rows].sort((a, b) => b.at.localeCompare(a.at))) {
    if (row.contentId === opts.contentId || latest.includes(row.contentId)) continue;
    latest.push(row.contentId);
    if (latest.length >= (opts.posts ?? CLIP_GAP_POSTS)) break;
  }
  const recent = rows.filter((r) => latest.includes(r.contentId)).map((r) => r.use.clipId);
  return [...new Set([...opts.blocked, ...recent])];
}

// Library clips that suit a search: most of the search's words among the
// clip's tags, best first (at most three, so fresh footage still comes in).
export function matchLibrary(library: readonly LibraryClip[], query: string, avoid: ReadonlySet<string> = new Set(), wide = false): StockVideo[] {
  const want = [...new Set(words(query))];
  if (want.length === 0) return [];
  return library
    .filter((c) => !avoid.has(c.clipId) && (wide ? c.width > c.height : true))
    .map((c) => {
      const tags = new Set(c.tags);
      const hits = want.filter((w) => tags.has(w) || [...tags].some((t) => t.length >= 5 && (t.startsWith(w) || w.startsWith(t)))).length;
      return { c, score: hits / want.length };
    })
    .filter((x) => x.score >= 0.6)
    .sort((a, b) => b.score - a.score || b.c.uses - a.c.uses)
    .slice(0, 3)
    .map(({ c }) => ({ id: c.clipId, url: c.url, width: c.width, height: c.height, seconds: c.seconds, credit: c.credit, source: c.source, about: c.about, thumb: c.thumb }));
}
