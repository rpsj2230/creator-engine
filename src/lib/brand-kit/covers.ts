// Cover images for the brand's channels: a YouTube banner, a Facebook cover,
// an X header, a LinkedIn banner, a profile picture, Instagram highlight
// covers, the small logo Google shows on its sign-in screen and the icon
// Meta shows when Facebook and Instagram are connected. Each is drawn
// from the Brand Kit (logo, colours, tagline, handle), so they match one
// another, and each keeps its words inside the part of the image that every
// device shows. Everything here is pure: sizes, safe areas, colours and words.

export type CoverKey = "youtube" | "facebook" | "x" | "linkedin" | "profile" | "highlight" | "google" | "meta";
export type CoverLayout = "wide" | "mark" | "highlight";

export type CoverSpec = {
  key: CoverKey;
  label: string;
  width: number;
  height: number;
  layout: CoverLayout;
  // The part of the image every device shows: the words and logo stay inside.
  safe: { x: number; y: number; w: number; h: number };
  file: string;
  // Where the owner uploads it, and what to know about how it is cropped.
  where: string;
  note: string;
};

export const COVERS: CoverSpec[] = [
  {
    key: "youtube",
    label: "YouTube channel banner",
    width: 2560,
    height: 1440,
    layout: "wide",
    safe: { x: 507, y: 508, w: 1546, h: 424 },
    file: "youtube-banner.png",
    where: "YouTube Studio → Customisation → Branding → Banner image → Upload.",
    note: "Phones show only the middle strip, computers a wider strip, televisions the whole image. The words sit in the middle strip, so nothing is cut off anywhere.",
  },
  {
    key: "facebook",
    label: "Facebook Page cover",
    width: 1640,
    height: 624,
    layout: "wide",
    safe: { x: 265, y: 64, w: 1110, h: 496 },
    file: "facebook-cover.png",
    where: "Your Facebook Page → the camera button on the cover → Upload photo.",
    note: "Phones crop the left and right edges. The words sit in the middle, which is always shown.",
  },
  {
    key: "x",
    label: "X (Twitter) header",
    width: 1500,
    height: 500,
    layout: "wide",
    safe: { x: 330, y: 70, w: 1110, h: 360 },
    file: "x-header.png",
    where: "X → Profile → Edit profile → the camera button on the header.",
    note: "Your profile picture covers the bottom-left corner, so the words sit to the right of it.",
  },
  {
    key: "linkedin",
    label: "LinkedIn banner",
    width: 1584,
    height: 396,
    layout: "wide",
    safe: { x: 450, y: 40, w: 1090, h: 316 },
    file: "linkedin-banner.png",
    where: "LinkedIn → your profile → the pencil on the background image → Upload photo.",
    note: "Your photo covers the bottom-left, so the words sit to the right of it.",
  },
  {
    key: "profile",
    label: "Profile picture",
    width: 1080,
    height: 1080,
    layout: "mark",
    safe: { x: 160, y: 160, w: 760, h: 760 },
    file: "profile-picture.png",
    where: "The profile picture on YouTube, Instagram, Facebook, X, LinkedIn and WhatsApp.",
    note: "Every service shows it in a circle; the logo sits well inside it.",
  },
  {
    key: "highlight",
    label: "Instagram highlight cover",
    width: 1080,
    height: 1920,
    layout: "highlight",
    safe: { x: 240, y: 660, w: 600, h: 600 },
    file: "instagram-highlight.png",
    where: "Instagram → your profile → hold a highlight → Edit highlight → Edit cover → choose the image.",
    note: "Instagram shows only the circle in the middle. One cover is made with your logo and one for each of your topics.",
  },
  {
    key: "google",
    label: "Logo for Google's sign-in screen",
    width: 120,
    height: 120,
    layout: "mark",
    safe: { x: 8, y: 8, w: 104, h: 104 },
    file: "google-app-logo.png",
    where: "Google Cloud → Google Auth Platform → Branding → App logo.",
    note: "120 by 120 pixels, as Google asks. Your logo on your brand's colour, so it is visible on Google's white screen.",
  },
  {
    key: "meta",
    label: "App icon for Meta (Facebook and Instagram)",
    width: 1024,
    height: 1024,
    layout: "mark",
    safe: { x: 64, y: 64, w: 896, h: 896 },
    file: "meta-app-icon.png",
    where: "developers.facebook.com → your app → App settings → Basic → App icon.",
    note: "1024 by 1024 pixels. Meta shows it when you connect Facebook and Instagram, and needs it before the app can go live.",
  },
];

export const isCoverKey = (value: unknown): value is CoverKey => COVERS.some((c) => c.key === value);
export const coverSpec = (key: CoverKey): CoverSpec => COVERS.find((c) => c.key === key) as CoverSpec;

// ------------------------------------------------------------------ designs
export type CoverStyle = "midnight" | "bold" | "paper";
export const COVER_STYLES: { key: CoverStyle; label: string; note: string }[] = [
  { key: "midnight", label: "Midnight", note: "Your dark brand colour with a soft glow of your accent colour. Calm and premium." },
  { key: "bold", label: "Bold", note: "Your accent colour as the background. Loud, easy to spot in a list of channels." },
  { key: "paper", label: "Paper", note: "A light background with dark words. Clean and editorial." },
];
export const coverStyle = (value: unknown): CoverStyle => (COVER_STYLES.some((s) => s.key === value) ? (value as CoverStyle) : "midnight");

const HEX = /^#[0-9a-fA-F]{6}$/;
const channels = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const toHex = (rgb: number[]): string => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

// A colour part of the way from one to another.
export function mix(from: string, to: string, share: number): string {
  const a = channels(HEX.test(from) ? from : "#000000");
  const b = channels(HEX.test(to) ? to : "#000000");
  return toHex(a.map((v, i) => v + (b[i] - v) * share));
}
export const rgba = (hex: string, alpha: number): string => {
  const [r, g, b] = channels(HEX.test(hex) ? hex : "#000000");
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
// How light a colour looks, from 0 (black) to 1 (white).
export function luminance(hex: string): number {
  if (!HEX.test(hex)) return 0;
  const part = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = channels(hex);
  return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export type CoverTheme = {
  // Background, from one corner to the other.
  bg: string;
  bg2: string;
  text: string;
  muted: string;
  // Lines, chips and the handle.
  accent: string;
  // The soft light behind the design, and the faint rings.
  glow: string;
  ring: string;
  // The disc the logo sits on: always dark, so a light logo shows on any design.
  disc: string;
  discEdge: string;
  chipFill: string;
  chipEdge: string;
};

const INK = "#0b1220";

// The colours of one design, from the Brand Kit's colours. Whatever the brand
// chose, words are given enough contrast to be read.
export function coverTheme(style: CoverStyle, kit: { background?: string | null; accent?: string | null; text?: string | null; secondary?: string | null }): CoverTheme {
  const base = HEX.test(kit.background ?? "") ? (kit.background as string) : "#04050c";
  const accent = HEX.test(kit.accent ?? "") ? (kit.accent as string) : "#38bdf8";
  // The brand's dark colour: its background if that is dark, otherwise ink.
  const dark = luminance(base) < 0.2 ? base : INK;
  if (style === "bold") {
    const second = HEX.test(kit.secondary ?? "") ? (kit.secondary as string) : mix(accent, "#000000", 0.38);
    const text = contrast("#ffffff", accent) >= 2.6 && contrast("#ffffff", second) >= 2.6 ? "#ffffff" : INK;
    return { bg: accent, bg2: second, text, muted: rgba(text, 0.86), accent: text, glow: rgba("#ffffff", 0.22), ring: rgba(text, 0.2), disc: dark, discEdge: rgba(text, 0.5), chipFill: rgba(text, 0.14), chipEdge: rgba(text, 0.55) };
  }
  if (style === "paper") {
    const ink = luminance(base) < 0.2 ? base : INK;
    // An accent too pale to read on white is deepened.
    const line = contrast(accent, "#f8fafc") >= 2.2 ? accent : mix(accent, "#000000", 0.4);
    return { bg: "#f8fafc", bg2: mix("#f8fafc", accent, 0.16), text: ink, muted: rgba(ink, 0.74), accent: line, glow: rgba(accent, 0.22), ring: rgba(line, 0.28), disc: ink, discEdge: rgba(line, 0.9), chipFill: rgba(line, 0.1), chipEdge: rgba(line, 0.7) };
  }
  // Midnight.
  const text = HEX.test(kit.text ?? "") && contrast(kit.text as string, dark) >= 7 ? (kit.text as string) : "#ffffff";
  const line = contrast(accent, dark) >= 3 ? accent : mix(accent, "#ffffff", 0.45);
  return { bg: dark, bg2: mix(dark, accent, 0.2), text, muted: rgba(text, 0.8), accent: line, glow: rgba(accent, 0.34), ring: rgba(line, 0.22), disc: mix(dark, accent, 0.1), discEdge: rgba(line, 0.75), chipFill: rgba(line, 0.12), chipEdge: rgba(line, 0.65) };
}

// ------------------------------------------------------------------ words
export type CoverSettings = { style: CoverStyle; line: string; topics: string[]; note: string };
export const EMPTY_COVER_SETTINGS: CoverSettings = { style: "midnight", line: "", topics: [], note: "" };

const clean = (value: unknown, max: number): string => String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// A topic the owner types may be a little longer than one cut from a pillar's name.
export const COVER_LIMITS = { line: 90, topic: 26, note: 40, topics: 3 };
const LABEL_CUT = 22;

export function parseCoverSettings(raw: unknown): CoverSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const topics = (Array.isArray(r.topics) ? r.topics : []).map((t) => clean(t, COVER_LIMITS.topic)).filter(Boolean).slice(0, COVER_LIMITS.topics);
  return { style: coverStyle(r.style), line: clean(r.line, COVER_LIMITS.line), topics, note: clean(r.note, COVER_LIMITS.note) };
}

// A pillar's name as a short label. A name that is already short is kept
// whole; a long one ("AI and automation for busy people") is cut at a natural
// break, never in the middle of a word or on a joining word.
export function topicLabel(name: string): string {
  const text = clean(name, 80).replace(/\s*[(:–—|].*$/, "");
  if (text.length <= COVER_LIMITS.topic) return text;
  let out = "";
  for (const word of text.split(" ")) {
    if (`${out} ${word}`.trim().length > LABEL_CUT) break;
    out = `${out} ${word}`.trim();
  }
  return (out || text.slice(0, LABEL_CUT)).replace(/[,;]$/, "").replace(/\s+(and|for|of|the|in|to|with|&)$/i, "").replace(/[,;]$/, "");
}

export type CoverText = { name: string; line: string; topics: string[]; handle: string; note: string };

// The words on the covers: what the owner typed, or what the Brand Kit holds.
export function coverText(settings: CoverSettings, brand: { name: string; tagline?: string | null; handle?: string | null; mission?: string | null; pillars?: string[] }): CoverText {
  const handle = clean(brand.handle, 40);
  const fallbackLine = clean(brand.tagline, COVER_LIMITS.line) || clean(brand.mission, COVER_LIMITS.line).replace(/[.。]\s.*$/, ".");
  const topics = settings.topics.length > 0 ? settings.topics : [...new Set((brand.pillars ?? []).map(topicLabel).filter(Boolean))].slice(0, COVER_LIMITS.topics);
  return {
    name: clean(brand.name, 40) || "Your brand",
    line: settings.line || fallbackLine,
    topics,
    handle: handle ? (handle.startsWith("@") ? handle : `@${handle}`) : "",
    note: settings.note,
  };
}

// ------------------------------------------------------------------ measures
// The wide designs are drawn for YouTube's safe strip (1546 by 424) and scaled
// to each other cover's own safe area.
export function coverScale(spec: CoverSpec): number {
  return Math.round(Math.min(spec.safe.w / 1546, spec.safe.h / 424) * 1000) / 1000;
}

// How large the brand's name can be drawn so that it fits the room it has.
// Width is estimated from the letters: narrow ones count for less.
export function textWidthEm(text: string): number {
  let em = 0;
  for (const ch of text) {
    if (/[ilI.,:;'|!]/.test(ch)) em += 0.3;
    else if (/[ftjr ]/.test(ch)) em += 0.38;
    else if (/[mwMW]/.test(ch)) em += 0.92;
    else if (/[A-Z0-9]/.test(ch)) em += 0.68;
    else em += 0.58;
  }
  return em;
}
export function fitFont(text: string, wanted: number, room: number, least = 0.5): number {
  const width = textWidthEm(text) * wanted;
  return width <= room ? wanted : Math.max(Math.round(wanted * least), Math.floor((room / textWidthEm(text)) * 0.98));
}

// A topic's name set on one or two short lines, for the circle in the middle
// of a highlight cover: "AI and automation" becomes "AI and" over
// "automation". A line never begins or ends on a joining word, and a name too
// long for two lines keeps its first words.
const JOINER = /^(and|for|of|the|in|to|with|&)$/i;
export function topicLines(topic: string, perLine = 11): string[] {
  const words = clean(topic, 60).split(" ").filter(Boolean);
  const lines: string[] = [];
  for (const word of words) {
    const last = lines[lines.length - 1];
    if (last !== undefined && `${last} ${word}`.length <= perLine) lines[lines.length - 1] = `${last} ${word}`;
    else if (last !== undefined && JOINER.test(word)) continue;
    else if (lines.length < 2) lines.push(word.slice(0, perLine));
    else break;
  }
  // Only the last line is tidied: "AI and" over "automation" reads as one phrase.
  return lines.map((line, index) => (index === lines.length - 1 ? line.replace(/\s+(and|for|of|the|in|to|with|&)$/i, "") : line).replace(/[,;]$/, "")).filter(Boolean);
}

// ------------------------------------------------------------------ kept in the kit
// Everything a cover is drawn from, as one string: when it changes, covers
// kept in the Brand Kit are out of date and can be saved again.
export function coverStamp(style: CoverStyle, text: CoverText, colors: { background: string | null; accent: string | null; text: string | null; secondary: string | null }, logoAssetId: string | null): string {
  return [style, text.name, text.line, text.topics.join("|"), text.handle, text.note, logoAssetId ?? "", colors.background ?? "", colors.accent ?? "", colors.text ?? "", colors.secondary ?? ""].join("~").slice(0, 400);
}

// The covers kept in the Brand Kit: which library file holds each, and what
// they were drawn from.
export type KeptCovers = { at: string; stamp: string; style: CoverStyle; files: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseKeptCovers(raw: unknown): KeptCovers | null {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!r || typeof r.at !== "string" || typeof r.stamp !== "string" || !r.files || typeof r.files !== "object") return null;
  const files: Record<string, string> = {};
  for (const [key, id] of Object.entries(r.files as Record<string, unknown>)) {
    if (/^[a-z0-9-]{2,30}$/.test(key) && typeof id === "string" && UUID.test(id)) files[key] = id;
  }
  return Object.keys(files).length > 0 ? { at: r.at, stamp: r.stamp, style: coverStyle(r.style), files } : null;
}

// Whether the kept covers still match the Brand Kit and the chosen design.
export const keptCoversCurrent = (kept: KeptCovers | null, stamp: string): boolean => Boolean(kept) && kept!.stamp === stamp;

// The kit's own profile picture is replaced by the drawn one only when there
// is none, or when it is one this page put there before: a photo the owner
// chose themselves is never overwritten.
export function shouldSetAvatar(currentAvatar: string | null | undefined, kept: KeptCovers | null): boolean {
  if (!currentAvatar) return true;
  return Boolean(kept) && Object.values(kept!.files).includes(currentAvatar);
}

// Every picture kept in the kit: each cover, and a highlight cover per topic.
export function coversToKeep(topics: string[]): { key: string; cover: CoverKey; topic: number | null; file: string; title: string }[] {
  const out: { key: string; cover: CoverKey; topic: number | null; file: string; title: string }[] = COVERS.map((c) => ({ key: c.key, cover: c.key, topic: null, file: c.file, title: c.label }));
  topics.slice(0, COVER_LIMITS.topics).forEach((topic, index) => out.push({ key: `highlight-${index + 1}`, cover: "highlight", topic: index, file: `instagram-highlight-${index + 1}.png`, title: `Instagram highlight cover: ${topic}` }));
  return out;
}
