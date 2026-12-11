// The styles of the covers that show the owner (Settings → Presenter → Cover
// styles), so that covers in a row do not all look the same: ten built in
// (the owner's choice of 11 December 2026), plus any the owner adds. A style
// is a few parts (cover-style parts below); cover.ts draws it.
//
// Which style a cover gets: a post made again keeps the cover it had; a
// campaign keeps one style (the one the owner chose for it, or else the one
// its first cover got); any other post gets the style used longest ago. The
// picture of the owner on it (a look's calm frame or cut-out, or one of the
// owner's photos) is likewise the one used longest ago. Pure and tested.
import { type CoverRecord, type FacePlace, type PresenterSettings, readyLooks, readyPhotos, styleKey } from "./presenter-core";

// ------------------------------------------------------------------ parts
// How the owner appears:
// - photo: the whole picture fills the cover, faded into the brand's
//   background colour where the words are;
// - closeup: the same, the face much larger;
// - cutout: the owner cut out (head and shoulders), standing on the bottom edge;
// - circle: the face in a circle with a ring in the accent colour, as in the videos;
// - card: the picture on a tilted card with rounded corners;
// - split: the picture above, a band of the background colour below.
export const COVER_YOU = ["photo", "closeup", "cutout", "circle", "card", "split"] as const;
// Where the owner stands (photo and cut-out only; the others are centred).
export const COVER_SIDES = ["left", "center", "right"] as const;
// Where the words go: above or below the owner, or beside them (the owner on
// one side, the words on the other).
export const COVER_WORDS = ["top", "bottom", "side"] as const;
// Behind a cut-out, circle or card: the brand's backdrop (background colour
// with a soft glow of the accent), the accent colour itself, the backdrop with
// a fine grid, or the picture blurred and darkened.
export const COVER_BACKDROPS = ["brand", "accent", "grid", "blur"] as const;
// The picture's colours: as they are, black and white, or in two shades of
// the brand's colours.
export const COVER_TONES = ["natural", "mono", "duotone"] as const;
// The key words: on a box of the accent colour, or drawn in the accent colour.
export const COVER_KEYS = ["box", "colour"] as const;

export type CoverYou = (typeof COVER_YOU)[number];
export type CoverSide = (typeof COVER_SIDES)[number];
export type CoverWords = (typeof COVER_WORDS)[number];
export type CoverBackdrop = (typeof COVER_BACKDROPS)[number];
export type CoverTone = (typeof COVER_TONES)[number];
export type CoverKeys = (typeof COVER_KEYS)[number];

export type CoverStyleSpec = {
  you: CoverYou;
  side: CoverSide;
  words: CoverWords;
  backdrop: CoverBackdrop;
  tone: CoverTone;
  keys: CoverKeys;
  // The words drawn large behind the owner (a cut-out in the middle, words on top).
  behind: boolean;
};

// Plain names for the settings page.
export const COVER_PART_LABELS = {
  you: { photo: "Full photo", closeup: "Big face close-up", cutout: "Cut out", circle: "In a circle", card: "On a tilted card", split: "Photo above, band below" },
  side: { left: "On the left", center: "In the middle", right: "On the right" },
  words: { top: "Above", bottom: "Below", side: "Beside" },
  backdrop: { brand: "Brand background", accent: "Accent colour", grid: "Brand background with a grid", blur: "The photo blurred" },
  tone: { natural: "Natural colours", mono: "Black and white", duotone: "Brand-colour duotone" },
  keys: { box: "On an accent box", colour: "In the accent colour" },
} as const satisfies { [K in keyof Omit<CoverStyleSpec, "behind">]: Record<CoverStyleSpec[K], string> };

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const centred = (you: CoverYou) => you === "circle" || you === "card" || you === "split" || you === "closeup";

// Any set of parts made into a style that can be drawn: parts that do not go
// together are settled the same way every time.
export function fixStyle(raw: unknown): CoverStyleSpec {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const you = oneOf(r.you, COVER_YOU, "cutout");
  let side = oneOf(r.side, COVER_SIDES, "center");
  let words = oneOf(r.words, COVER_WORDS, you === "cutout" || you === "circle" ? "top" : "bottom");
  let backdrop = oneOf(r.backdrop, COVER_BACKDROPS, "brand");
  const tone = oneOf(r.tone, COVER_TONES, "natural");
  const keys = oneOf(r.keys, COVER_KEYS, "box");
  if (centred(you)) side = "center";
  // The words beside the owner need the owner on one side.
  if (words === "side" && side === "center") words = you === "cutout" || you === "circle" ? "top" : "bottom";
  // A cut-out stands on the bottom edge, so its words go above or beside it.
  if (you === "cutout" && words === "bottom") words = side === "center" ? "top" : "side";
  // The band below a split photo is where its words go.
  if (you === "split") words = "bottom";
  // A full photo, close-up or split fills the cover: nothing shows behind it.
  if (you === "photo" || you === "closeup" || you === "split") backdrop = "brand";
  const behind = r.behind === true && you === "cutout" && side === "center" && words === "top";
  return { you, side, words, backdrop, tone, keys, behind };
}

// One line describing a style, for the settings page.
export function styleSummary(spec: CoverStyleSpec): string {
  const l = COVER_PART_LABELS;
  const where = spec.side === "center" || centred(spec.you) ? "" : ` ${l.side[spec.side].toLowerCase()}`;
  const words = spec.behind ? "words large behind me" : spec.words === "side" ? "words beside me" : `words ${spec.words === "top" ? "above" : "below"}`;
  const parts = [`${l.you[spec.you]}${where}`, words];
  if (spec.you === "cutout" || spec.you === "circle" || spec.you === "card") parts.push(l.backdrop[spec.backdrop].toLowerCase());
  if (spec.tone !== "natural") parts.push(l.tone[spec.tone].toLowerCase());
  parts.push(`key words ${l.keys[spec.keys].toLowerCase()}`);
  return parts.join(", ");
}

// ------------------------------------------------------------------ styles
export type CoverStyle = { key: string; name: string; spec: CoverStyleSpec; builtIn: boolean };

const S = (key: string, name: string, spec: Partial<CoverStyleSpec>): CoverStyle => ({ key, name, spec: fixStyle(spec), builtIn: true });

// The ten styles the owner chose (samples sent on 11 December 2026), in order.
export const BUILT_IN_STYLES: readonly CoverStyle[] = [
  S("fade", "Full photo, dark fade", { you: "photo", side: "center", words: "bottom", keys: "box" }),
  S("behind", "Words behind me", { you: "cutout", side: "center", words: "top", backdrop: "blur", keys: "colour", behind: true }),
  S("left", "Me left, words right", { you: "cutout", side: "left", words: "side", backdrop: "brand", keys: "colour" }),
  S("pop", "Colour pop", { you: "cutout", side: "right", words: "side", backdrop: "accent", keys: "colour" }),
  S("split", "Photo above, words below", { you: "split", keys: "box" }),
  S("closeup", "Big face close-up", { you: "closeup", words: "bottom", keys: "box" }),
  S("mono", "Black and white", { you: "photo", side: "right", words: "side", tone: "mono", keys: "colour" }),
  S("circle", "Circle, like the video", { you: "circle", words: "top", backdrop: "grid", keys: "box" }),
  S("card", "Poster card", { you: "card", words: "bottom", backdrop: "brand", keys: "box" }),
  S("duotone", "Brand-colour duotone", { you: "photo", side: "center", words: "top", tone: "duotone", keys: "box" }),
];

// The look covers had before the styles (the owner cut out below the words,
// on the brand's backdrop): what a cover made by an older app version
// draws, and the style of a look prepared before 11 December 2026.
export const LEGACY_STYLE: CoverStyleSpec = fixStyle({ you: "cutout", side: "center", words: "top", backdrop: "brand", keys: "box" });

// Every style, built in and added, with whether it is switched on.
export function allCoverStyles(p: PresenterSettings): (CoverStyle & { on: boolean })[] {
  const custom = p.customStyles.map((c) => ({ key: c.id, name: c.name, spec: fixStyle(c.spec), builtIn: false }));
  return [...BUILT_IN_STYLES, ...custom].map((s) => ({ ...s, on: !p.coverStylesOff.includes(s.key) }));
}

export const coverStyle = (p: PresenterSettings, key: string | null | undefined): CoverStyle | null => (key ? (allCoverStyles(p).find((s) => s.key === key) ?? null) : null);

// A new added style's key: "c-" and a short random part, not already used.
export function newStyleKey(p: PresenterSettings, random: () => number = Math.random): string {
  for (;;) {
    const key = `c-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
    if (!p.customStyles.some((c) => c.id === key) && styleKey(key)) return key;
  }
}

// ------------------------------------------------------------------ pictures
// A picture of the owner for a cover: a look (its calm frame and cut-out) or
// a photo. Each part comes with where the face is in it.
export type CoverSource = {
  id: string; // "look:<id>" or "photo:<id>"
  still: { assetId: string; face: FacePlace } | null;
  cutout: { assetId: string; face: FacePlace | null } | null;
};

// The pictures ready for covers. With `lookId` (the look the video itself
// shows), that look stands in for the other looks, so the cover and the
// video show the same outfit unless a photo is chosen.
export function coverSources(p: PresenterSettings, lookId?: string | null): CoverSource[] {
  const looks = readyLooks(p);
  const own = lookId ? looks.filter((l) => l.id === lookId) : [];
  const out: CoverSource[] = [];
  for (const l of own.length ? own : looks) {
    const still = l.stillAssetId && l.stillFace ? { assetId: l.stillAssetId, face: l.stillFace } : null;
    const cutout = l.cutoutAssetId ? { assetId: l.cutoutAssetId, face: l.cutoutFace } : null;
    if (still || cutout) out.push({ id: `look:${l.id}`, still, cutout });
  }
  for (const ph of readyPhotos(p)) {
    out.push({
      id: `photo:${ph.id}`,
      still: ph.stillAssetId && ph.stillFace ? { assetId: ph.stillAssetId, face: ph.stillFace } : null,
      cutout: ph.cutoutAssetId && ph.cutoutFace ? { assetId: ph.cutoutAssetId, face: ph.cutoutFace } : null,
    });
  }
  return out;
}

// Can this picture be drawn in this style? A cut-out style needs a cut-out
// whose face is known (looks prepared before 11 December 2026 have none until
// prepared again); every other style needs the whole picture.
export const sourceFits = (source: CoverSource, spec: CoverStyleSpec): boolean => (spec.you === "cutout" ? Boolean(source.cutout?.face) : Boolean(source.still));

// When each style and each picture was last used, from the history (newest
// first): its position, or Infinity if not in it.
const lastUse = (history: CoverRecord[], pick: (h: CoverRecord) => string | null, key: string): number => {
  const i = history.findIndex((h) => pick(h) === key);
  return i < 0 ? Infinity : i;
};

export type CoverChoice = { style: CoverStyle; source: CoverSource };

// The cover for a post: which style and which picture (null when no style is
// on or no picture fits one, and the post keeps the usual cover).
export function pickCover(p: PresenterSettings, post: { contentId: string; campaignId: string | null; lookId?: string | null }): CoverChoice | null {
  const sources = coverSources(p, post.lookId);
  const styles = allCoverStyles(p).filter((s) => s.on && sources.some((src) => sourceFits(src, s.spec)));
  if (styles.length === 0) return null;
  const history = p.coverHistory;
  const earlier = history.find((h) => h.contentId === post.contentId) ?? null;
  const usable = (key: string | null | undefined) => styles.find((s) => s.key === key) ?? null;

  const style =
    // The same post made again keeps its cover.
    usable(earlier?.style) ??
    // A campaign keeps one style: the owner's choice, or its first cover's.
    (post.campaignId ? (usable(p.campaignStyles[post.campaignId]) ?? usable(history.find((h) => h.campaignId === post.campaignId)?.style)) : null) ??
    // Otherwise the style used longest ago (the first in order if never).
    styles.reduce((best, s) => (lastUse(history, (h) => h.style, s.key) > lastUse(history, (h) => h.style, best.key) ? s : best));

  const fitting = sources.filter((src) => sourceFits(src, style.spec));
  const source =
    fitting.find((src) => src.id === earlier?.source) ??
    fitting.reduce((best, src) => (lastUse(history, (h) => h.source, src.id) > lastUse(history, (h) => h.source, best.id) ? src : best));
  return { style, source };
}

// Is any picture ready for a cover in any style that is on?
export const coverReady = (p: PresenterSettings, lookId?: string | null): boolean => {
  const sources = coverSources(p, lookId);
  return allCoverStyles(p).some((s) => s.on && sources.some((src) => sourceFits(src, s.spec)));
};

// The record kept of a cover (presenter-core withCoverRecord).
export const coverRecord = (choice: CoverChoice, post: { contentId: string; campaignId: string | null }, now: Date = new Date()): CoverRecord => ({
  contentId: post.contentId,
  campaignId: post.campaignId,
  style: choice.style.key,
  source: choice.source.id,
  at: now.toISOString(),
});

// A campaign's style as the owner set it on the campaign page ("auto": none).
export function withCampaignStyle(p: PresenterSettings, campaignId: string, style: string | "auto"): PresenterSettings {
  const next = { ...p.campaignStyles };
  if (style === "auto" || !coverStyle(p, style)) delete next[campaignId];
  else next[campaignId] = style;
  return { ...p, campaignStyles: next };
}
