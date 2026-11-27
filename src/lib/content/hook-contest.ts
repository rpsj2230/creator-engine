// The hook contest: the first line decides whether anyone watches. After
// the first draft, an independent reviewer writes five other openings, each
// with a different proven formula, and judges all six against the same
// tests; the strongest one opens the post. A new hook may not claim anything
// the script does not support (its numbers must be in the script). Pure.

import type { Draft } from "./produce";

export type HookOption = { text: string; formula: string };
export type ContestResult = { hooks: HookOption[]; best: number; why: string };

const FALLBACK_FORMULAS = [
  "Surprising fact or number the script proves",
  "Common mistake (“Most people … wrong”)",
  "Direct question the viewer is already asking",
  "Bold, specific promise of what they will be able to do",
  "Before and after in one line",
  "Myth versus truth",
];

export function hookContestPrompt(draft: Draft, opts: { formulas?: string[]; language: string }): string {
  const formulas = (opts.formulas && opts.formulas.length >= 3 ? opts.formulas : FALLBACK_FORMULAS).slice(0, 8);
  return [
    "You judge the opening line of a short vertical video. The current hook is option 0.",
    "",
    `Current hook (0): ${draft.hook}`,
    "",
    "Script:",
    draft.script,
    "",
    `Write five other hooks in ${opts.language}, each with a different formula from this list:`,
    ...formulas.map((f) => `- ${f}`),
    "",
    "Then judge all six hooks on these tests:",
    "1. Stops a scrolling viewer within two seconds.",
    "2. Specific: a number, a named thing or a concrete situation, not a vague promise.",
    "3. Opens a question the script really answers (no bait the script does not pay off).",
    "4. Honest: every number and claim in it is in the script.",
    "5. Short and natural to say aloud: at most 14 words.",
    "6. Speaks to the viewer (you, your), never to “guys” or “everyone”.",
    "",
    'Reply with JSON only: {"hooks":[{"text":"...","formula":"..."} x5],"best":0-5,"why":"one sentence"}. "best" is 0 when the current hook is the strongest.',
  ].join("\n");
}

const numbersIn = (text: string) => (text.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]$/, "").replace(/,/g, ""));
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function parseContest(text: string): ContestResult | null {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const data = JSON.parse(json) as { hooks?: unknown; best?: unknown; why?: unknown };
    const hooks = (Array.isArray(data.hooks) ? data.hooks : [])
      .map((h) => (h ?? {}) as { text?: unknown; formula?: unknown })
      .map((h) => ({ text: typeof h.text === "string" ? h.text.replace(/\s+/g, " ").trim() : "", formula: typeof h.formula === "string" ? h.formula.trim().slice(0, 80) : "" }))
      .filter((h) => h.text)
      .slice(0, 5);
    const best = Number(data.best);
    if (!Number.isInteger(best) || best < 0 || best > hooks.length) return null;
    return { hooks, best, why: typeof data.why === "string" ? data.why.slice(0, 300) : "" };
  } catch {
    return null;
  }
}

// The draft with the winning hook, when it is a different, honest, short one
// and the script opens with the old hook (so the spoken words change too).
export function applyContest(draft: Draft, result: ContestResult | null): { draft: Draft; changed: boolean; why: string } {
  if (!result || result.best === 0) return { draft, changed: false, why: result?.why ?? "" };
  const winner = result.hooks[result.best - 1];
  if (!winner) return { draft, changed: false, why: "" };
  const words = winner.text.split(/\s+/).filter(Boolean).length;
  const said = new Set(numbersIn(draft.script));
  if (words > 16 || words < 3 || !numbersIn(winner.text).every((n) => said.has(n))) return { draft, changed: false, why: "The winning hook was too long or claimed a number the script does not say." };
  // The script must open with the old hook for the spoken words to be swapped.
  const old = norm(draft.hook);
  const opening = draft.script.trimStart();
  const firstLine = opening.split(/\n/)[0];
  const firstSentence = opening.match(/^[\s\S]*?[.!?।](\s|$)/)?.[0] ?? firstLine;
  const piece = [firstLine, firstSentence].find((p) => norm(p) === old || (old.length > 10 && norm(p).startsWith(old)));
  if (!piece) return { draft, changed: false, why: "The script does not open with its hook, so it was left as written." };
  const rest = opening.slice(piece.length).replace(/^\s+/, "");
  const script = `${winner.text}${/[.!?।]$/.test(winner.text) ? "" : "."}${firstLine === piece ? "\n" : " "}${rest}`;
  return { draft: { ...draft, hook: winner.text, script }, changed: true, why: result.why };
}
