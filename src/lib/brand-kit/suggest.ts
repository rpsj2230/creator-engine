import { categoryFor } from "@/lib/content/templates";
import { EMPTY_IDENTITY, type BrandIdentity } from "./identity";

// Fills in a Brand Kit for the owner. Everything here is worked out from what
// the brand already has — its name, handle, tagline, pillars and colours — by
// fixed rules, so it needs no AI and gives the same answer every time. The
// owner can change any of it afterwards; nothing they wrote is ever replaced.

export type BrandFacts = {
  brandName: string;
  handle: string | null;
  pillars: string[];
  background: string; // #RRGGBB
  accent: string;
  text: string;
  year: number;
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const rgb = (hex: string): [number, number, number] => {
  const h = HEX.test(hex) ? hex.slice(1) : "000000";
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const mixHex = (a: string, b: string, t: number): string => {
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${c(ar, br)}${c(ag, bg)}${c(ab, bb)}`;
};

// A plain name for a colour ("cyan", "deep navy"), for describing the look in words.
export function colourName(hex: string): string {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const spread = max - min;
  // A very dark colour can still lean clearly towards a hue (a navy that is
  // nearly black); only a colour with no lean at all is black, white or grey.
  const lean = max === 0 ? 0 : spread / max;
  if (spread < 0.08 && !(light < 0.2 && lean > 0.4)) return light < 0.15 ? "near-black" : light > 0.85 ? "white" : "grey";
  let hue = max === r ? ((g - b) / spread) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  hue = (hue * 60 + 360) % 360;
  const name = hue < 15 || hue >= 345 ? "red" : hue < 45 ? "orange" : hue < 70 ? "yellow" : hue < 165 ? "green" : hue < 185 ? "teal" : hue < 205 ? "cyan" : hue < 255 ? "blue" : hue < 290 ? "purple" : "pink";
  if (light < 0.2) return name === "blue" || name === "cyan" ? "deep navy" : `very dark ${name}`;
  return light < 0.35 ? `deep ${name}` : light > 0.75 ? `pale ${name}` : name;
}

// "The Bright Side" -> "TheBrightSide".
export function brandHashtag(name: string): string {
  return name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("")
    .slice(0, 40);
}

// A complete suggested identity for a brand.
export function suggestIdentity(f: BrandFacts): BrandIdentity {
  const cats = new Set(f.pillars.map((p) => categoryFor(p)));
  const ai = cats.has("ai");
  const nri = cats.has("nri");
  const name = f.brandName.trim() || "This brand";
  const follow = f.handle?.trim() || name;
  const dark = rgb(f.background).reduce((s, v) => s + v, 0) / 765 < 0.4;

  const mission = ai && nri
    ? `${name} makes AI and automation practical for everyday work, and shares honest, useful notes on life as an Indian professional abroad.`
    : ai
      ? `${name} makes AI and automation practical for everyday work, one clear step at a time.`
      : nri
        ? `${name} shares honest, useful notes on building a life abroad as an Indian professional.`
        : `${name} shares clear, practical ideas${f.pillars.length ? ` on ${f.pillars.slice(0, 3).join(", ")}` : ""} that people can act on today.`;
  const audience = ai && nri
    ? "Working professionals and students in India, and Indians living abroad, who are curious about AI and about life overseas but short on time."
    : ai
      ? "Working professionals and students who want to use AI and automation at work without the jargon."
      : nri
        ? "Indians living abroad, and those planning to move, who want straight answers from someone who has done it."
        : "Busy people who want clear, practical guidance they can use straight away.";
  const signOff = ai && nri
    ? `Follow ${follow} for practical AI tips and honest notes on life abroad.`
    : ai
      ? `Follow ${follow} for one practical AI idea at a time.`
      : nri
        ? `Follow ${follow} for honest notes on life abroad.`
        : `Follow ${follow} for more.`;
  const settings = nri ? "everyday settings in India and Singapore: homes, offices, streets and skylines" : "everyday settings: homes, offices and city streets";
  const tech = ai ? " Laptops, phones and screens where they fit the subject." : "";

  return {
    ...EMPTY_IDENTITY,
    secondaryColor: mixHex(f.background, f.accent, dark ? 0.32 : 0.18),
    neutralColor: mixHex(f.text, f.background, 0.45),
    mission,
    audience,
    toneWords: ["clear", "warm", "practical", "honest", "encouraging"],
    preferredWords: ["step by step", "in plain words", "here is how", "try this today", "what actually works"],
    avoidWords: ["hack", "guru", "secret", "guaranteed", "overnight", "get rich quick", "mind-blowing", "crush it"],
    brandHashtags: [brandHashtag(name), ...(nri ? ["NRILife", "IndiansAbroad"] : []), ...(ai ? ["AIForEveryone", "AutomationTips"] : [])].filter(Boolean).slice(0, 5),
    signOff,
    imageStyle: `Clean, modern and uncluttered. ${dark ? `${colourName(f.background).replace(/^./, (c) => c.toUpperCase())} backgrounds with bright ${colourName(f.accent)} highlights` : `Light, airy backgrounds with ${colourName(f.accent)} accents`}, soft natural light. Real-looking people in ${settings}.${tech} No cartoon style, and no words or logos in the picture.`,
    copyrightLine: `© ${f.year} ${name}. All rights reserved.`,
    disclaimer: nri || ai ? "Views are my own. Nothing here is financial, legal or immigration advice." : "",
  };
}

const LABELS: [keyof BrandIdentity, string][] = [
  ["secondaryColor", "secondary colour"],
  ["neutralColor", "neutral colour"],
  ["mission", "what the brand is for"],
  ["audience", "who it speaks to"],
  ["toneWords", "tone"],
  ["preferredWords", "words you like"],
  ["avoidWords", "words to avoid"],
  ["brandHashtags", "brand hashtags"],
  ["signOff", "caption sign-off"],
  ["imageStyle", "imagery style"],
  ["copyrightLine", "copyright line"],
  ["disclaimer", "disclaimer"],
];

const isEmpty = (value: unknown): boolean => value === null || value === "" || (Array.isArray(value) && value.length === 0);

// The current identity with every empty part filled from the suggestion.
// Anything the owner has set is left exactly as it is.
export function fillMissing(current: BrandIdentity, suggestion: BrandIdentity): { identity: BrandIdentity; filled: string[] } {
  const identity: BrandIdentity = { ...current, profiles: { ...current.profiles } };
  const filled: string[] = [];
  for (const [key, label] of LABELS) {
    if (isEmpty(current[key]) && !isEmpty(suggestion[key])) {
      (identity as Record<string, unknown>)[key] = suggestion[key];
      filled.push(label);
    }
  }
  return { identity, filled };
}
