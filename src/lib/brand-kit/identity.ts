// The wider brand identity: everything an established brand's kit holds beyond
// a logo and three colours. It is stored as one JSON document on the Brand Kit
// (migration 0028) and, more importantly, each part is used by the system:
//
//   logo variants        the right mark is chosen for a light or dark slide
//   secondary colour     the wash behind slide images
//   voice rules          given to the writer on every brief
//   words to avoid       given to the writer, and enforced by the quality check
//   brand hashtags       added to every post when it is published or exported
//   sign-off             added to the end of every caption
//   imagery style        added to every AI image request
//   profiles, legal      shown on the brand sheet and in the kit download
//
// Pure and tested. Anything missing or malformed reads as "not set".

import { isBuiltInVoice } from "@/lib/media/builtin-voices";
import { DEFAULT_PRESENTER, parsePresenter, type PresenterSettings } from "@/lib/media/presenter-core";
export type SocialProfiles = { youtube: string; instagram: string; facebook: string; linkedin: string; x: string; whatsapp: string; website: string };

export type BrandIdentity = {
  // Logo variants (media asset ids). Empty means "use the main logo".
  logoOnDarkAssetId: string | null; // a light-coloured logo, for dark backgrounds
  logoOnLightAssetId: string | null; // a dark-coloured logo, for light backgrounds
  iconAssetId: string | null; // the mark alone, without the name
  // Palette beyond accent / background / text.
  secondaryColor: string | null;
  neutralColor: string | null;
  // Voice and messaging.
  mission: string;
  audience: string;
  toneWords: string[]; // e.g. clear, warm, practical
  preferredWords: string[];
  avoidWords: string[];
  // Words always said another way, e.g. "AI chatbot" → "AI agent". The old
  // words are also treated as words to avoid.
  wordSwaps: WordSwap[];
  // On every post.
  brandHashtags: string[];
  signOff: string; // a closing line added to captions
  // Imagery.
  imageStyle: string; // how brand visuals should look
  // Strict visual rules: the owner's own words (given to every agent that
  // plans visuals) and the words that mark a stock clip, photo or picture
  // prompt as never to be used (see media/visual-rules).
  visualRules: string;
  blockedVisuals: string[];
  // The built-in voice for English posts and for Hindi posts (keys from
  // BUILT_IN_VOICES; empty means the default).
  builtInVoice: string;
  builtInVoiceHindi: string;
  // The owner's recording of their own voice (a media asset id), used when
  // "My own voice" is chosen.
  ownVoiceAssetId: string | null;
  // The owner as presenter: their looks (outfits), their cloned voice and
  // which videos show them (see media/presenter-core).
  presenter: PresenterSettings;
  // Profiles and legal.
  profiles: SocialProfiles;
  copyrightLine: string;
  disclaimer: string;
};

export type WordSwap = { from: string; to: string };

// Reads "old → new" lines (also "->" or "=>"; several old words may be
// separated by "/" ). Up to 30 rules.
export function parseWordSwaps(raw: unknown): WordSwap[] {
  const lines: unknown[] = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/\n+/) : [];
  const out: WordSwap[] = [];
  for (const line of lines) {
    if (line && typeof line === "object" && "from" in line && "to" in line) {
      const from = String((line as WordSwap).from).trim().slice(0, 60);
      const to = String((line as WordSwap).to).trim().slice(0, 60);
      if (from && to && from.toLowerCase() !== to.toLowerCase()) out.push({ from, to });
      continue;
    }
    if (typeof line !== "string") continue;
    const m = /^(.+?)\s*(?:→|->|=>)\s*(.+)$/.exec(line.trim());
    if (!m) continue;
    const to = m[2].trim().slice(0, 60);
    for (const from of m[1].split("/").map((w) => w.trim().slice(0, 60)).filter(Boolean)) if (to && from.toLowerCase() !== to.toLowerCase()) out.push({ from, to });
  }
  const seen = new Set<string>();
  return out.filter((w) => (seen.has(w.from.toLowerCase()) ? false : (seen.add(w.from.toLowerCase()), true))).slice(0, 30);
}

export const wordSwapLines = (swaps: WordSwap[]): string => swaps.map((w) => `${w.from} → ${w.to}`).join("\n");

// What every agent is told about the brand's words (planners, writer,
// reviewers, captions), or "" when nothing is set.
export function wordRules(identity: Pick<BrandIdentity, "preferredWords" | "avoidWords" | "wordSwaps">): string {
  const byTarget = new Map<string, string[]>();
  for (const w of identity.wordSwaps) byTarget.set(w.to, [...(byTarget.get(w.to) ?? []), w.from]);
  const lines = [
    ...[...byTarget].map(([to, from]) => `Always say “${to}”, never ${from.map((f) => `“${f}”`).join(" or ")} (titles, hooks, scripts, captions and slides).`),
    identity.preferredWords.length ? `Words and phrases the brand likes to use: ${identity.preferredWords.join(", ")}.` : "",
    identity.avoidWords.length ? `Never use these words or phrases: ${identity.avoidWords.join(", ")}.` : "",
  ].filter(Boolean);
  return lines.length ? lines.map((l) => `- ${l}`).join("\n") : "";
}

export const EMPTY_PROFILES: SocialProfiles = { youtube: "", instagram: "", facebook: "", linkedin: "", x: "", whatsapp: "", website: "" };
export const EMPTY_IDENTITY: BrandIdentity = {
  logoOnDarkAssetId: null,
  logoOnLightAssetId: null,
  iconAssetId: null,
  secondaryColor: null,
  neutralColor: null,
  mission: "",
  audience: "",
  toneWords: [],
  preferredWords: [],
  avoidWords: [],
  wordSwaps: [],
  brandHashtags: [],
  signOff: "",
  imageStyle: "",
  visualRules: "",
  blockedVisuals: [],
  builtInVoice: "",
  builtInVoiceHindi: "",
  ownVoiceAssetId: null,
  presenter: DEFAULT_PRESENTER,
  profiles: EMPTY_PROFILES,
  copyrightLine: "",
  disclaimer: "",
};

export const IDENTITY_LIMITS = { text: 600, line: 200, words: 20, hashtags: 8 } as const;

import { visualTerms } from "@/lib/media/visual-rules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^#[0-9a-fA-F]{6}$/;
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const id = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v : null);
const color = (v: unknown): string | null => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : null);

// "clear, warm; Practical" or ["clear", "warm"] -> ["clear", "warm", "practical"].
export function wordList(v: unknown, max: number = IDENTITY_LIMITS.words): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\n]+/) : [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const word = item.replace(/\s+/g, " ").trim().slice(0, 40);
    if (word && !out.some((w) => w.toLowerCase() === word.toLowerCase())) out.push(word);
    if (out.length >= max) break;
  }
  return out;
}

export function hashtagList(v: unknown, max: number = IDENTITY_LIMITS.hashtags): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,;]+/) : [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const tag = item.replace(/^#+/, "").replace(/[^\p{L}\p{M}\p{N}_]/gu, "").slice(0, 40);
    if (tag && !out.some((t) => t.toLowerCase() === tag.toLowerCase())) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

export function parseIdentity(raw: unknown): BrandIdentity {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY_IDENTITY;
  const r = raw as Record<string, unknown>;
  const p = (r.profiles && typeof r.profiles === "object" ? r.profiles : {}) as Record<string, unknown>;
  return {
    logoOnDarkAssetId: id(r.logoOnDarkAssetId),
    logoOnLightAssetId: id(r.logoOnLightAssetId),
    iconAssetId: id(r.iconAssetId),
    secondaryColor: color(r.secondaryColor),
    neutralColor: color(r.neutralColor),
    mission: text(r.mission, IDENTITY_LIMITS.text),
    audience: text(r.audience, IDENTITY_LIMITS.text),
    toneWords: wordList(r.toneWords, 8),
    preferredWords: wordList(r.preferredWords),
    avoidWords: wordList(r.avoidWords),
    wordSwaps: parseWordSwaps(r.wordSwaps),
    brandHashtags: hashtagList(r.brandHashtags),
    signOff: text(r.signOff, IDENTITY_LIMITS.line),
    imageStyle: text(r.imageStyle, IDENTITY_LIMITS.text),
    visualRules: typeof r.visualRules === "string" ? r.visualRules.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2000) : "",
    blockedVisuals: visualTerms(r.blockedVisuals),
    builtInVoice: isBuiltInVoice(r.builtInVoice, "English") ? r.builtInVoice : "",
    builtInVoiceHindi: isBuiltInVoice(r.builtInVoiceHindi, "Hindi") ? r.builtInVoiceHindi : "",
    ownVoiceAssetId: id(r.ownVoiceAssetId),
    presenter: parsePresenter(r.presenter),
    profiles: {
      youtube: text(p.youtube, 120),
      instagram: text(p.instagram, 120),
      facebook: text(p.facebook, 120),
      linkedin: text(p.linkedin, 120),
      x: text(p.x, 120),
      whatsapp: text(p.whatsapp, 120),
      website: text(p.website, 200),
    },
    copyrightLine: text(r.copyrightLine, IDENTITY_LIMITS.line),
    disclaimer: text(r.disclaimer, IDENTITY_LIMITS.text),
  };
}

// ------------------------------------------------------------------ use
// Perceived lightness of a colour, 0 (black) to 1 (white).
export function luminance(hex: string): number {
  if (!HEX.test(hex)) return 0;
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

// The mark to put on a background of the given colour: the variant made for
// that kind of background if there is one, otherwise the watermark, the logo.
export function markFor(background: string, identity: BrandIdentity, kit: { watermark_asset_id?: string | null; logo_asset_id?: string | null }): string | null {
  const variant = luminance(background) < 0.4 ? identity.logoOnDarkAssetId : identity.logoOnLightAssetId;
  return variant ?? kit.watermark_asset_id ?? kit.logo_asset_id ?? null;
}

// A post's hashtags with the brand's own added (never duplicated), capped.
export function withBrandHashtags(hashtags: string[], identity: BrandIdentity, max = 15): string[] {
  const out = hashtags.map((h) => h.replace(/^#+/, "")).filter(Boolean);
  for (const tag of identity.brandHashtags) {
    if (out.length >= max) break;
    if (!out.some((h) => h.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out;
}

// Whether the caption already signs off the brand's way: the sign-off itself,
// or, for a sign-off of five words or more, a line opening with its first
// four words ("Follow @brand for practical AI tips." for "Follow @brand for
// practical AI tips and more."), so a caption never asks twice.
export function hasSignOff(caption: string, signOff: string): boolean {
  const squash = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
  const line = squash(signOff);
  const text = squash(caption);
  if (!line || text.includes(line)) return true;
  const words = line.split(" ");
  return words.length >= 5 && text.includes(words.slice(0, 4).join(" "));
}

// A caption with the brand's sign-off as its last line, unless it is already there.
export function withSignOff(caption: string, identity: BrandIdentity): string {
  const line = identity.signOff.trim();
  if (!line || hasSignOff(caption, line)) return caption;
  return [caption.trim(), line].filter(Boolean).join("\n\n");
}

// What the writer is told about the brand's voice, or "" when nothing is set.
export function voiceBrief(identity: BrandIdentity): string {
  const lines = [
    identity.mission ? `What the brand is for: ${identity.mission}` : "",
    identity.audience ? `Who it speaks to: ${identity.audience}` : "",
    identity.toneWords.length ? `Tone: ${identity.toneWords.join(", ")}.` : "",
  ].filter(Boolean);
  const words = wordRules(identity);
  return lines.length || words ? `Brand voice (from the Brand Kit):\n${[...lines.map((l) => `- ${l}`), words].filter(Boolean).join("\n")}` : "";
}

// The words to avoid that actually appear in a piece of text.
export function avoidWordsIn(textToCheck: string, identity: BrandIdentity): string[] {
  const lower = textToCheck.toLowerCase();
  return [...new Set([...identity.avoidWords, ...identity.wordSwaps.map((w) => w.from)])].filter((w) => {
    const word = w.toLowerCase();
    // Whole words only for plain ASCII words, so "ace" does not match "space".
    return /^[a-z0-9' -]+$/.test(word) ? new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(lower) : lower.includes(word);
  });
}

// An AI image request with the brand's imagery style added.
export function withImageStyle(prompt: string, imageStyle: string): string {
  const style = imageStyle.replace(/\s+/g, " ").trim().slice(0, 300);
  return style ? `${prompt} Brand style: ${style}` : prompt;
}

// How complete the kit is, for the progress shown to the owner.
export function identityChecklist(identity: BrandIdentity, kit: { logo_asset_id?: string | null; watermark_asset_id?: string | null; tagline?: string | null; handle?: string | null }): { label: string; done: boolean }[] {
  return [
    { label: "Logo", done: Boolean(kit.logo_asset_id) },
    { label: "Watermark", done: Boolean(kit.watermark_asset_id) },
    { label: "Logo for dark and light backgrounds", done: Boolean(identity.logoOnDarkAssetId && identity.logoOnLightAssetId) },
    { label: "Icon", done: Boolean(identity.iconAssetId) },
    { label: "Secondary colour", done: Boolean(identity.secondaryColor) },
    { label: "Tagline", done: Boolean(kit.tagline?.trim()) },
    { label: "Mission and audience", done: Boolean(identity.mission && identity.audience) },
    { label: "Tone of voice", done: identity.toneWords.length > 0 },
    { label: "Words to avoid", done: identity.avoidWords.length > 0 },
    { label: "Brand hashtags", done: identity.brandHashtags.length > 0 },
    { label: "Caption sign-off", done: Boolean(identity.signOff) },
    { label: "Imagery style", done: Boolean(identity.imageStyle) },
    { label: "Social profiles", done: Boolean(kit.handle?.trim()) || Object.values(identity.profiles).some(Boolean) },
    { label: "Copyright line", done: Boolean(identity.copyrightLine) },
  ];
}
