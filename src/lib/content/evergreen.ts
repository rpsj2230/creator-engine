import type { Brief } from "./produce";
import { extractJson } from "./quality";
import { normalizeFormat } from "./templates";

// The evergreen bank: while AI is working, the system writes timeless posts,
// puts them through the same review loop as any other post, and saves the ones
// that pass. When no AI is available, calendar slots are filled from this bank
// first. Only the pure decisions live here; the AI calls are in evergreen-run.ts.

export type PillarRef = { id: string; name: string };
export type AvailableRef = { pillar_id: string | null; format: string; language: string };
export type BankedPost = {
  id: string;
  pillar_id: string | null;
  format: string;
  language: string;
  title: string;
  hook: string;
  script: string;
  caption: string;
  hashtags: string[];
};
export type Slot = { pillar: PillarRef; format: "short_video" | "carousel"; language: string };

// How many unused posts to hold in reserve for each pillar.
export const TARGET_VIDEOS = 4;
export const TARGET_CAROUSELS = 1;

const isHindi = (language: string) => /hindi|[ऀ-ॿ]/i.test(language);
export const bankLanguage = (language: string): "Hindi" | "English" => (isHindi(language) ? "Hindi" : "English");
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

// What to write next: the pillars furthest below their reserve first, one post
// at a time so every pillar is topped up evenly; videos before carousels.
export function topUpPlan(opts: { pillars: PillarRef[]; available: AvailableRef[]; language: string; max: number }): Slot[] {
  const language = bankLanguage(opts.language);
  const count = (pillarId: string, format: string) =>
    opts.available.filter((a) => a.pillar_id === pillarId && normalizeFormat(a.format) === format && bankLanguage(a.language) === language).length;

  const slots: Slot[] = [];
  for (const [format, target] of [["short_video", TARGET_VIDEOS], ["carousel", TARGET_CAROUSELS]] as const) {
    const have = new Map(opts.pillars.map((p) => [p.id, count(p.id, format)]));
    for (;;) {
      // The pillar with the largest remaining shortfall (first listed wins ties).
      const next = opts.pillars
        .map((p) => ({ p, shortfall: target - (have.get(p.id) ?? 0) }))
        .filter((x) => x.shortfall > 0)
        .sort((a, b) => b.shortfall - a.shortfall)[0];
      if (!next) break;
      slots.push({ pillar: next.p, format, language });
      have.set(next.p.id, (have.get(next.p.id) ?? 0) + 1);
    }
  }
  return slots.slice(0, Math.max(0, opts.max));
}

// Asks for timeless topic ideas for one pillar, steering away from what exists.
export function topicPrompt(opts: { pillarName: string; language: string; avoidTitles: string[] }): string {
  const avoid = opts.avoidTitles.slice(0, 60);
  return (
    `Propose 5 evergreen post topics for the content pillar "${opts.pillarName}".\n` +
    `Evergreen means the advice stays true and useful for years: no news, dates, prices, statistics, product versions or current events.\n` +
    `Each topic must be specific and practical — a how-to, a checklist, a common mistake, or a clear comparison — and phrased as a short title.\n` +
    (avoid.length ? `Do not repeat or closely resemble any of these existing titles:\n${avoid.map((t) => `- ${t}`).join("\n")}\n` : "") +
    `Write the topics in ${bankLanguage(opts.language)}.\n` +
    `Reply with only a JSON object: {"topics": string[]}.`
  );
}

// Reads topics from a reply: a JSON object if there is one, otherwise a list.
export function parseTopics(text: string): string[] {
  const data = extractJson(text);
  const raw: unknown[] = Array.isArray(data?.topics)
    ? (data?.topics as unknown[])
    : text.split("\n").map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""));
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const topic = item.trim().replace(/^["'“]+|["'”]+$/g, "");
    if (topic.length < 8 || topic.length > 120 || /[{}[\]]/.test(topic)) continue;
    if (seen.has(norm(topic))) continue;
    seen.add(norm(topic));
    topics.push(topic);
  }
  return topics;
}

// The first proposed topic the brand does not already have.
export function pickTopic(topics: string[], existingTitles: string[]): string | null {
  const taken = new Set(existingTitles.map(norm));
  return topics.find((t) => !taken.has(norm(t))) ?? null;
}

// The brief for an evergreen post. No sources are attached, so the linter
// blocks any statistic — which is exactly right for a timeless post.
export function evergreenBrief(opts: { title: string; pillarName: string; format: string; language: string; styleExamples?: string[]; lessons?: string[]; playbook?: Brief["playbook"]; brandVoice?: string; avoidWords?: string[]; narrator?: Brief["narrator"] }): Brief {
  return {
    title: opts.title,
    pillar: opts.pillarName,
    format: normalizeFormat(opts.format),
    language: bankLanguage(opts.language),
    angle:
      "Evergreen: this post must stay true and useful for years. No news, dates, prices, statistics, product versions or current events. Make it practical and specific, with steps a person can act on today.",
    sources: [],
    styleExamples: opts.styleExamples,
    lessons: opts.lessons,
    playbook: opts.playbook,
    brandVoice: opts.brandVoice,
    avoidWords: opts.avoidWords,
    narrator: opts.narrator,
  };
}

// An unused banked post for a slot: right format and language, from the same
// pillar if there is one, otherwise one saved without a pillar.
export function pickBanked(opts: { bank: BankedPost[]; pillarId: string | null; format: string; language: string; usedTitles?: string[] }): BankedPost | null {
  const format = normalizeFormat(opts.format);
  const language = bankLanguage(opts.language);
  const used = new Set((opts.usedTitles ?? []).map(norm));
  const pool = opts.bank.filter((b) => normalizeFormat(b.format) === format && bankLanguage(b.language) === language && !used.has(norm(b.title)));
  return pool.find((b) => opts.pillarId !== null && b.pillar_id === opts.pillarId) ?? pool.find((b) => b.pillar_id === null) ?? null;
}
