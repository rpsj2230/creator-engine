import type { Draft } from "./produce";
import { lintDraft } from "./lint";
import { LIBRARY } from "./library";
import { pickBanked, type BankedPost } from "./evergreen";
import { categoryFor, normalizeFormat, type Exemplar } from "./templates";

// What the system does when no AI model is available at all: instead of leaving
// a calendar slot empty — or assembling something weak from a template — it
// prepares a "stand-in" that is good without any model:
//   1. a complete evergreen post from the seeded library, or
//   2. for carousels, a reading list built from the brand's own collected research.
// Both are deterministic, and both must clear the quality linter. The owner
// still approves it; the originally planned topic returns to the ideas list.

export type ResearchLink = { title: string; url: string; summary?: string | null };
export type StandIn = {
  kind: "library" | "roundup";
  key: string;
  title: string;
  draft: Draft;
  lintScore: number;
  note: string;
  // Set when the post came from the brand's own evergreen bank.
  bankId?: string;
};

const norm = (s: string) => s.trim().toLowerCase();
const isHindi = (language: string) => /hindi|[ऀ-ॿ]/i.test(language);

// The next unused library post for this slot: same format and language, and from
// the pillar's own category so the content mix is preserved.
export function pickLibraryPost(opts: { pillarName: string; format: string; language: string; usedTitles: string[]; library?: Exemplar[] }): Exemplar | null {
  const format = normalizeFormat(opts.format);
  const language = isHindi(opts.language) ? "Hindi" : "English";
  const category = categoryFor(opts.pillarName);
  const used = new Set(opts.usedTitles.map(norm));
  // The brand's own version of the library (edits applied, switched-off posts
  // removed) when it has one.
  const pool = (opts.library ?? LIBRARY).filter((p) => p.format === format && p.language === language && !used.has(norm(p.title)));
  const match = category === "general" ? pool : pool.filter((p) => p.category === category);
  return match[0] ?? null;
}

const COUNT_WORD = ["", "", "", "Three", "Four", "Five"];

function firstSentence(text: string, max = 150): string {
  const clean = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const sentence = clean.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? clean;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

// A reading-list carousel from the brand's collected research. Every line comes
// from a real, linked source — nothing is invented.
export function buildRoundup(opts: { research: ResearchLink[]; pillarName: string; dateLabel: string }): { title: string; draft: Draft } | null {
  const links = opts.research.filter((r) => r.title?.trim() && /^https:\/\//.test(r.url)).slice(0, 5);
  if (links.length < 3) return null;
  const count = COUNT_WORD[links.length];
  const hook = `${count} reads worth your time this week.`;
  const slides = [
    `${count} reads worth your time this week`,
    ...links.map((l, i) => {
      const why = l.summary ? firstSentence(l.summary) : "";
      return `${i + 1}. ${l.title.trim()}${why ? `\n${why}` : ""}`;
    }),
    "Links are in the caption. Save this and tell me which one you read first.",
  ];
  const category = categoryFor(opts.pillarName);
  const hashtags =
    category === "ai"
      ? ["ai", "technews", "reading", "learning"]
      : category === "nri"
        ? ["nri", "indiansabroad", "reading", "lifeabroad"]
        : ["reading", "learning", "weeklyreads"];
  return {
    title: `Worth reading this week (${opts.dateLabel})`,
    draft: {
      hook,
      script: slides.join("\n---\n"),
      caption: `This week's reading list:\n${links.map((l, i) => `${i + 1}. ${l.title.trim()} — ${l.url}`).join("\n")}\nWhich one are you opening first?`,
      hashtags,
      mediaIds: [],
    },
  };
}

// The stand-in for a slot, or null if nothing of sufficient quality is available
// (in which case the slot simply keeps waiting for AI).
export function standIn(opts: {
  pillarName: string;
  format: string;
  language: string;
  usedTitles: string[];
  research: ResearchLink[];
  dateLabel: string;
  // The brand's own unused evergreen posts (written and reviewed by AI earlier).
  bank?: BankedPost[];
  pillarId?: string | null;
  // The brand's edited library; the built-in one is used when not given.
  library?: Exemplar[];
}): StandIn | null {
  const format = normalizeFormat(opts.format);

  // 1. The brand's own bank first: it is in the brand's voice and already reviewed.
  const banked = pickBanked({ bank: opts.bank ?? [], pillarId: opts.pillarId ?? null, format, language: opts.language, usedTitles: opts.usedTitles });
  if (banked) {
    const lint = lintDraft(
      { hook: banked.hook, script: banked.script, caption: banked.caption, hashtags: banked.hashtags, mediaIds: [] },
      { format, language: banked.language, hasSources: false },
    );
    if (!lint.blocking) {
      return {
        kind: "library",
        key: `bank:${banked.id}`,
        bankId: banked.id,
        title: banked.title,
        draft: lint.fixed,
        lintScore: lint.score,
        note: "Taken from your evergreen bank (written and reviewed by AI earlier), because no AI model was available today. Review it, or use Recreate once AI is back.",
      };
    }
  }

  // 2. Then the built-in library.
  const post = pickLibraryPost(opts);
  if (post) {
    const lint = lintDraft(
      { hook: post.hook, script: post.script, caption: post.caption, hashtags: post.hashtags, mediaIds: [] },
      { format, language: post.language, hasSources: false },
    );
    if (!lint.blocking) {
      return {
        kind: "library",
        key: post.key,
        title: post.title,
        draft: lint.fixed,
        lintScore: lint.score,
        note: "Prepared without AI from the evergreen library, because no AI model was available. Review it, or use Recreate once AI is back.",
      };
    }
  }

  if (format === "carousel" && !isHindi(opts.language)) {
    const roundup = buildRoundup(opts);
    if (roundup && !opts.usedTitles.map(norm).includes(norm(roundup.title))) {
      const lint = lintDraft(roundup.draft, { format, language: "English", hasSources: true });
      // Headlines come from outside sources, so hold the result to the bar.
      if (!lint.blocking && lint.score >= 85) {
        return {
          kind: "roundup",
          key: "roundup",
          title: roundup.title,
          draft: lint.fixed,
          lintScore: lint.score,
          note: "Prepared without AI as a reading list from your collected research, because no AI model was available. Review the links before approving.",
        };
      }
    }
  }
  return null;
}
