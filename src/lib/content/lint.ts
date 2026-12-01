import { CAROUSEL_MAX_SLIDES } from "@/lib/campaigns/explainers";
import type { Draft } from "./produce";

// A deterministic, rule-based quality check that needs no AI at all. It catches
// the low-quality patterns weak models produce — clichés, missing hooks or CTAs,
// placeholder text, bad hashtags, unverifiable stats — auto-fixes what is safe to
// fix mechanically, and scores the rest. It runs on every draft so quality never
// depends only on how strong the model is.

export type LintIssue = { rule: string; message: string; severity: "block" | "warn" };
export type LintResult = { fixed: Draft; issues: LintIssue[]; score: number; blocking: boolean };
export type LintOptions = {
  format: string;
  language: string;
  hasSources: boolean;
  // Words the brand never uses (Brand Kit). Found ones are flagged.
  avoidWords?: string[];
};

// Phrases that signal filler or an "AI tell". Case-insensitive, matched loosely.
export const CLICHES = [
  "in today's fast-paced world", "in today's digital age", "in today's world", "in the modern world",
  "in conclusion", "without further ado", "buckle up", "let's dive", "dive in", "delve into", "delving",
  "unlock the power", "unlock the potential", "unleash", "game-changer", "game changer", "revolutionize",
  "revolutionary", "cutting-edge", "state-of-the-art", "seamlessly", "elevate your", "to the next level",
  "look no further", "rest assured", "needless to say", "it's important to note", "it is important to note",
  "ever-evolving", "ever evolving", "navigating the", "tapestry", "a testament to", "in this article",
  "in this video we will", "as an ai", "as a language model", "i cannot assist", "i'm sorry, but",
  "supercharge", "turbocharge", "harness the power", "the key takeaway", "at the end of the day",
];

// Markers of unfinished or templated output that must never ship.
export const PLACEHOLDERS = ["lorem ipsum", "[placeholder]", "[insert", "<insert", "your brand name", "xxxx", "{{", "}}", "[todo]", "tbd"];

// Signals a call to action is present. Phrase-based, so ordinary uses of words
// like "follow" ("steps a human would follow") do not count.
const CTA_PATTERNS = [
  /\bfollow (me|us|for|along|@)/i, /\bcomments?\b/i, /\bsave (this|it)\b/i, /\bshare (this|it|with)\b/i,
  /\bsubscribe\b/i, /\blink in bio\b/i, /\blet me know\b/i, /\btell me\b/i, /\bdrop a\b/i, /\bsign up\b/i,
  /\bjoin (me|us|the)\b/i, /\bdm (me|us)\b/i, /\bswipe\b/i, /\bwhich one\b/i, /\bbookmark\b/i, /\brepost\b/i,
  /\bcheck out\b/i, /\btry (this|it)\b/i, /\bwatch (till|until|to) the end\b/i,
  // Hindi calls to action (comment, follow, share, save, tell us, subscribe).
  /कमेंट|फॉलो|शेयर|सेव|बताइए|बताएं|बताओ|सब्सक्राइब/,
];
// A closing question is also an invitation to engage.
function hasCta(script: string, caption: string): boolean {
  if (CTA_PATTERNS.some((p) => p.test(script) || p.test(caption))) return true;
  return /\?\s*$/.test(script.trim()) || /\?\s*$/.test(caption.trim());
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const lower = (s: string) => s.toLowerCase();

function countEmoji(s: string): number {
  return (s.match(/\p{Extended_Pictographic}/gu) ?? []).length;
}

// Safe, mechanical fixes only — never rewrites prose.
function autofix(draft: Draft): Draft {
  const hashtags = [
    ...new Map(
      draft.hashtags
        .map((h) => h.replace(/\s+/g, "").replace(/^#+/, ""))
        .filter(Boolean)
        .map((h) => [h.toLowerCase(), h]),
    ).values(),
  ].slice(0, 12);
  const tidy = (s: string) => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  return { ...draft, hook: tidy(draft.hook), script: tidy(draft.script), caption: tidy(draft.caption), hashtags };
}

export function wordRange(format: string): [number, number] {
  switch (format) {
    case "short_video":
      return [90, 190];
    case "long_video":
      return [800, 1700];
    case "text":
      return [200, 460];
    case "image":
      return [10, 80];
    default:
      return [40, 320];
  }
}

// Every rule the linter can raise, in plain words. The Playbook page shows this
// list, and a test keeps it complete, so what the owner reads is what is enforced.
// "either" means a mild case lowers the score and a severe case blocks the post.
export const LINT_RULES: { rule: string; title: string; detail: string; severity: "block" | "warn" | "either" }[] = [
  { rule: "hook_missing", title: "Every post needs a hook", detail: "The first line must grab attention. A post with no hook is blocked.", severity: "block" },
  { rule: "placeholder", title: "No unfinished text", detail: "Placeholder or template leftovers (for example “lorem ipsum”, “[insert …]”, “TBD”) block the post.", severity: "block" },
  { rule: "unverified_stat", title: "No statistic without a source", detail: "A percentage, a large number or “studies show” with no source attached blocks the post: remove it or attach the source.", severity: "block" },
  { rule: "too_short", title: "Long enough for the format", detail: "A little under the target length lowers the score; far under it (less than 60% of the minimum) blocks the post.", severity: "either" },
  { rule: "cliche", title: "No filler or “AI-tell” phrases", detail: "One or two stock phrases lower the score; three or more block the post.", severity: "either" },
  { rule: "brand_avoid", title: "None of the words your brand avoids", detail: "The words listed under “Words to avoid” in your Brand Kit. One or two lower the score; three or more block the post.", severity: "either" },
  { rule: "lang_mismatch", title: "The script is in the post's language", detail: "A post marked English but written mostly in another script is blocked; a post marked Hindi but not written in Devanagari is flagged.", severity: "either" },
  { rule: "hook_long", title: "Keep the hook short", detail: "About 15 words at most.", severity: "warn" },
  { rule: "too_long", title: "Not longer than the format allows", detail: "Scripts over the target length are flagged for trimming.", severity: "warn" },
  { rule: "carousel_slides", title: "Carousels need at least 4 slides", detail: "Slides are separated by a line containing only ---.", severity: "warn" },
  { rule: "carousel_too_many", title: "Carousels have at most 8 slides", detail: "A carousel finishes its point or concept within 8 slides; a longer one is blocked until it is tightened (pair steps or cut repeats).", severity: "block" },
  { rule: "cta_missing", title: "End with a call to action", detail: "Ask a question, or invite the viewer to save, share, comment or follow.", severity: "warn" },
  { rule: "hashtags_none", title: "Hashtags are required", detail: "Add 3 to 10 relevant hashtags.", severity: "warn" },
  { rule: "hashtags_few", title: "At least 3 hashtags", detail: "One or two hashtags are too few to help discovery.", severity: "warn" },
  { rule: "emoji_overload", title: "Go easy on emojis", detail: "More than 12 emojis in one post is flagged.", severity: "warn" },
  { rule: "shouting", title: "No shouting", detail: "Three or more ALL-CAPS words are flagged.", severity: "warn" },
];

// Points taken off 100 per problem. A post under 85 cannot be approved.
export const LINT_PENALTY = { block: 25, warn: 8 } as const;

export function lintDraft(input: Draft, opts: LintOptions): LintResult {
  const fixed = autofix(input);
  const issues: LintIssue[] = [];
  const add = (rule: string, message: string, severity: "block" | "warn" = "warn") => issues.push({ rule, message, severity });

  const script = fixed.script;
  const whole = `${fixed.hook}\n${script}\n${fixed.caption}`;
  const wholeLower = lower(whole);

  // Hook.
  if (!fixed.hook.trim()) add("hook_missing", "No hook — the first line must grab attention.", "block");
  else if (words(fixed.hook).length > 16) add("hook_long", "Hook is too long; keep it under ~15 words.");

  // Length for the format.
  const [min, max] = wordRange(opts.format);
  const n = words(script).length;
  if (n < min) add("too_short", `Script is ${n} words; aim for ${min}-${max}.`, n < Math.floor(min * 0.6) ? "block" : "warn");
  else if (n > max) add("too_long", `Script is ${n} words; aim for ${min}-${max}.`);

  // Carousel structure.
  if (opts.format === "carousel") {
    const slides = script.split(/\n-{3,}\n|\n---\n/).map((s) => s.trim()).filter(Boolean);
    if (slides.length < 4) add("carousel_slides", "A carousel needs at least 4 slides separated by lines of ---.", "warn");
    else if (slides.length > CAROUSEL_MAX_SLIDES) add("carousel_too_many", `This carousel has ${slides.length} slides; at most ${CAROUSEL_MAX_SLIDES}. Finish the concept within ${CAROUSEL_MAX_SLIDES} slides: pair steps or cut repeats.`, "block");
  }

  // Clichés / AI tells.
  const found = CLICHES.filter((c) => wholeLower.includes(c));
  if (found.length) add("cliche", `Remove filler/AI-tell phrases: ${found.slice(0, 4).join("; ")}${found.length > 4 ? "…" : ""}.`, found.length >= 3 ? "block" : "warn");

  // Words the brand has said it never uses.
  if (opts.avoidWords && opts.avoidWords.length > 0) {
    const hit = opts.avoidWords.filter((w) => {
      const word = w.toLowerCase().trim();
      if (!word) return false;
      return /^[a-z0-9' -]+$/.test(word) ? new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(wholeLower) : wholeLower.includes(word);
    });
    if (hit.length) add("brand_avoid", `Uses words your brand avoids: ${hit.slice(0, 5).join(", ")}.`, hit.length >= 3 ? "block" : "warn");
  }

  // Placeholder / unfinished.
  const ph = PLACEHOLDERS.filter((p) => wholeLower.includes(p));
  if (ph.length) add("placeholder", `Contains placeholder/unfinished text: ${ph.join(", ")}.`, "block");

  // Call to action.
  if (!hasCta(script, fixed.caption)) {
    add("cta_missing", "No clear call to action (ask a question, or say follow/save/comment).");
  }

  // Hashtags.
  if (fixed.hashtags.length === 0) add("hashtags_none", "Add 3-10 relevant hashtags.");
  else if (fixed.hashtags.length < 3) add("hashtags_few", "Use at least 3 hashtags.");

  // Unverifiable statistics when no source is attached.
  if (!opts.hasSources) {
    // Note: "%" is not a word character, so it must not be followed by \b.
    const stat = /\b\d+(\.\d+)?\s?(%|percent\b)/i.test(whole) || /\b\d[\d,.]*\s?(million|billion|crore|lakh)\b/i.test(whole) || /\b(studies show|research shows|according to|a survey|statistics say)\b/i.test(wholeLower);
    if (stat) add("unverified_stat", "States a statistic with no source attached — remove it or add a source.", "block");
  }

  // Emoji overload.
  if (countEmoji(whole) > 12) add("emoji_overload", "Too many emojis; use a few at most.");

  // Shouting.
  const caps = script.match(/\b[A-Z]{4,}\b/g) ?? [];
  if (caps.length >= 3) add("shouting", "Avoid ALL-CAPS words; they read as shouting.");

  // Language match.
  const dev = /[ऀ-ॿ]/.test(script);
  if (/hindi/i.test(opts.language) && !dev) add("lang_mismatch", "Marked Hindi but the script is not in Hindi script.", "warn");
  if (!/hindi/i.test(opts.language) && dev && (script.match(/[ऀ-ॿ]/g) ?? []).length > script.length * 0.3) {
    add("lang_mismatch", "Marked English but the script is mostly non-English.", "block");
  }

  const blocking = issues.some((i) => i.severity === "block");
  const score = Math.max(0, 100 - issues.reduce((sum, i) => sum + LINT_PENALTY[i.severity], 0));
  return { fixed, issues, score, blocking };
}

// A one-line feedback list for the reviser.
export function lintFeedback(result: LintResult): string[] {
  return result.issues.map((i) => `${i.severity === "block" ? "Must fix" : "Improve"}: ${i.message}`);
}
