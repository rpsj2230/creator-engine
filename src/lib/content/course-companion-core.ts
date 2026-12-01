// The build-along companion of a course episode (series.ts): what a viewer
// needs to do the episode's hands-on step on their own after watching.
//   - steps: short numbered actions, from opening the tool to seeing the result;
//   - code: for a build episode, one complete program for a Google Colab
//     notebook that continues the previous episode's code (cells split by
//     "# %%"), shown on the episode's public page, offered as a notebook to
//     download, and quoted line for line on the video's code boards;
//   - needs: the packages it installs;
//   - questions: three self-check questions with their answers.
// Written once per script by the writer's AI (one request), after the script,
// so the code follows the steps the video walks through. Kept in the activity
// log against the post. Pure: the prompt, the checks and the notebook are
// tested directly.

import type { CourseEpisode } from "./series";

export const COMPANION_ACTION = "course.companion";
export const COMPANION_FAILED_ACTION = "course.companion_failed";
export const COMPANION_MAX_CODE = 9000;

export type CompanionQuestion = { q: string; a: string };
export type Companion = { key: string; steps: string[]; code: string; needs: string[]; questions: CompanionQuestion[] };

const tidy = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

// A fingerprint of the script the companion was written from: a new script
// means a new companion.
export function companionKey(script: string | null | undefined): string {
  let h = 2166136261;
  for (const ch of (script ?? "").replace(/\s+/g, " ").trim()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `s:${h.toString(36)}`;
}

export function companionPrompt(opts: {
  series: string;
  episode: number;
  title: string;
  lesson: CourseEpisode;
  level: { number: number; total: number; name: string } | null;
  stack?: string;
  project?: string;
  script: string;
  previousCode?: string | null;
}): string {
  const build = opts.lesson.practice.kind === "build";
  return [
    `You are preparing the build-along page for episode ${opts.episode} of "${opts.series}", a free course that takes a complete beginner to building AI agents on their own.`,
    `Episode: ${opts.title}.${opts.level ? ` Level ${opts.level.number} of ${opts.level.total}: ${opts.level.name}.` : ""}`,
    `After this episode the viewer can ${opts.lesson.outcome}.`,
    `Today's hands-on step (${build ? "build-along code" : "a no-code exercise"}): ${opts.lesson.practice.task}`,
    ...(build && opts.stack ? [`Tools the whole course uses (keep to them): ${opts.stack}`] : []),
    ...(build && opts.project ? [`The project: ${opts.project}`] : []),
    ...(build && opts.previousCode ? ["", "The previous episode's code (continue from it: the same setup, names and style; repeat the setup cell so this notebook also runs on its own):", "```python", opts.previousCode.slice(0, 6000), "```"] : []),
    "",
    "The episode's script (follow the same steps, in the same order, with the same names):",
    opts.script.slice(0, 12000),
    "",
    'Answer with JSON only: {"steps": ["..."], "code": "...", "needs": ["..."], "questions": [{"q": "...", "a": "..."}]}',
    `- steps: 3 to 8 short actions a beginner follows, from opening the tool to seeing the result: where to click, what to paste, what they should see.${build ? " The first step opens a new Google Colab notebook; one step adds the API key in Colab's Secrets panel (the key icon) when the code needs one." : " For this episode the steps are the whole exercise."}`,
    build
      ? '- code: one complete Python program for Google Colab that runs as it is once the steps are done, split into cells by lines that say exactly "# %%". Install packages at the top with "!pip install -q ...". Read any key with google.colab.userdata, never typed into the code. A short plain-English comment above every few lines, and print statements that show the result. Lines under 70 characters. Under 120 lines. Use only libraries and calls you are sure exist in their current versions, and the simplest code a beginner can read.'
      : '- code: "" (this episode has no code).',
    `- needs: ${build ? "the packages the code installs" : "[]"}.`,
    `- questions: exactly 3 self-check questions on the episode's key ideas${opts.lesson.terms.length ? ` and terms (${opts.lesson.terms.map((t) => t.term).join(", ")})` : ""}, each with an answer of one or two sentences.`,
  ].join("\n");
}

const fenced = /^```[a-z]*\n?|\n?```$/gi;

// Reads the AI's answer; null when it is not usable.
export function parseCompanion(text: string, key: string, build: boolean): Companion | null {
  const json = text.match(/\{[\s\S]*\}/)?.[0] ?? "";
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).map((x) => tidy(x, 300)).filter(Boolean).slice(0, 10);
  const code = typeof raw.code === "string" ? raw.code.replace(/\r\n/g, "\n").replace(fenced, "").replace(/\s+$/, "") : "";
  const needs = (Array.isArray(raw.needs) ? raw.needs : []).map((x) => tidy(x, 60)).filter(Boolean).slice(0, 12);
  const questions = (Array.isArray(raw.questions) ? raw.questions : [])
    .map((x) => ({ q: tidy((x as { q?: unknown })?.q, 240), a: tidy((x as { a?: unknown })?.a, 500) }))
    .filter((x) => x.q && x.a)
    .slice(0, 5);
  if (steps.length < 2 || questions.length < 2) return null;
  if (build) {
    if (code.length < 40 || code.length > COMPANION_MAX_CODE) return null;
    // A key typed into the code would be copied by every viewer.
    if (/\b(sk-[A-Za-z0-9]{16,}|gsk_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/.test(code)) return null;
  }
  return { key, steps, code: build ? code : "", needs, questions };
}

export function parseCompanionRecord(details: unknown): Companion | null {
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  if (typeof d.key !== "string" || !Array.isArray(d.steps) || !Array.isArray(d.questions)) return null;
  return {
    key: d.key,
    steps: d.steps.filter((x): x is string => typeof x === "string"),
    code: typeof d.code === "string" ? d.code : "",
    needs: Array.isArray(d.needs) ? d.needs.filter((x): x is string => typeof x === "string") : [],
    questions: d.questions.filter((x): x is CompanionQuestion => Boolean(x && typeof (x as CompanionQuestion).q === "string" && typeof (x as CompanionQuestion).a === "string")),
  };
}

// The code's cells (split at "# %%" lines), empty cells dropped.
export function codeCells(code: string): string[] {
  return code
    .split(/^# %%.*$/m)
    .map((c) => c.replace(/^\n+|\s+$/g, ""))
    .filter((c) => c.trim().length > 0);
}

const norm = (line: string) => line.replace(/\s+/g, " ").trim();

// Whether every line a code board shows is a line of the episode's code (so
// the screen never shows code the viewer will not find on the page).
export function linesInCode(lines: readonly string[], code: string): boolean {
  if (lines.length === 0 || !code) return false;
  const have = new Set(code.split("\n").map(norm).filter(Boolean));
  return lines.every((l) => have.has(norm(l)));
}

// A Jupyter notebook (opens in Google Colab: File, Upload notebook) with the
// episode's title, outcome and steps, then the code cell by cell.
export function notebookFile(opts: { title: string; outcome: string; steps: string[]; code: string; link?: string }): string {
  const md = (text: string) => ({ cell_type: "markdown", metadata: {}, source: text.split("\n").map((l, i, all) => (i < all.length - 1 ? `${l}\n` : l)) });
  const cell = (text: string) => ({ cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: text.split("\n").map((l, i, all) => (i < all.length - 1 ? `${l}\n` : l)) });
  const intro = [`# ${opts.title}`, "", `**By the end you can** ${opts.outcome}.`, "", "## Steps", ...opts.steps.map((s, i) => `${i + 1}. ${s}`), ...(opts.link ? ["", `Watch the episode: ${opts.link}`] : [])].join("\n");
  return JSON.stringify(
    {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { kernelspec: { name: "python3", display_name: "Python 3" }, language_info: { name: "python" }, colab: { provenance: [] } },
      cells: [md(intro), ...codeCells(opts.code).map(cell)],
    },
    null,
    1,
  );
}
