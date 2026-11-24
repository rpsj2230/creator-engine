// When a post fails review because it needs the owner's own experience, the
// owner is asked short questions instead. The writer never invents personal
// facts: it leaves blanks in square brackets and, usually, a note such as
// "[Owner: please confirm these before recording. 1) The city you moved from.
// 2) Your commute: ...]". Those become the questions. The answers are saved
// as verified personal knowledge, so every later post can use them too, and
// the post is rewritten with them. Pure and tested.

export const OWNER_QUESTIONS_ACTION = "content.owner_questions";
export const OWNER_ANSWER_TAG = "answered-for-a-post";
export const MAX_QUESTIONS = 8;

export type OwnerQuestions = {
  questions: string[];
  // What not to share (from the writer's note), shown above the questions.
  note: string;
  answered: boolean;
  source: "draft" | "ai" | "topic";
};

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const strip = (text: string) => tidy(text).replace(/^[\s.:;,-]+|[\s.;,]+$/g, "");

// Sentences that only say what to leave out belong to the note, not to a question.
const RULE = /^(no |leave out|do not|don't|never |avoid |nothing )/i;

// The blanks and the owner's note in a draft.
export function draftGaps(text: string): { asks: string[]; note: string; blanks: string[] } {
  const asks: string[] = [];
  const rules: string[] = [];
  const ownerNote = /\[\s*owner\s*:\s*([\s\S]*?)\]/i.exec(text);
  if (ownerNote) {
    // "please confirm these before recording. ... 1) X. 2) Y." -> X, Y
    const parts = ownerNote[1].split(/\s*(?:^|\s)(\d{1,2})\)\s+/).slice(1);
    for (let i = 1; i < parts.length; i += 2) {
      const sentences = parts[i].split(/(?<=[.!?])\s+/).map(strip).filter(Boolean);
      const keep: string[] = [];
      for (const sentence of sentences) {
        // A rule after the last point applies to all of them; one inside a point stays with it.
        if (RULE.test(sentence) && i === parts.length - 1 && keep.length > 0) rules.push(sentence);
        else keep.push(sentence);
      }
      const ask = keep.join(". ");
      if (ask.length >= 3) asks.push(ask);
    }
  }
  const blanks: string[] = [];
  for (const match of text.matchAll(/\[([^\]\n]{2,80})\]/g)) {
    const blank = strip(match[1]);
    if (/^owner\b/i.test(blank) || /^https?:/i.test(blank)) continue;
    if (!blanks.some((b) => b.toLowerCase() === blank.toLowerCase())) blanks.push(blank);
  }
  return { asks, note: rules.join(". "), blanks };
}

const capital = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

// The questions a draft asks of the owner: its numbered points when it has
// them, else its blanks.
export function questionsFromDraft(text: string): { questions: string[]; note: string } {
  const gaps = draftGaps(text);
  const questions = (gaps.asks.length > 0 ? gaps.asks : gaps.blanks.map((b) => capital(b))).slice(0, MAX_QUESTIONS);
  return { questions, note: gaps.note };
}

// Whether a failed post failed for want of the owner's own details: it has
// blanks for them, or the reviewers said its personal parts are missing.
export function needsOwnerDetails(text: string, issues: string[]): boolean {
  const gaps = draftGaps(text);
  if (gaps.asks.length > 0 || gaps.blanks.length > 0) return true;
  return issues.some((issue) => /placeholder|fill-in template|no (confirmed )?personal|personal (detail|experience|lesson|story|moment)|first-hand|own experience|real experience|confirmed personal/i.test(issue));
}

// Questions for a post with no blanks, when no AI model can phrase them.
export function questionsFromTopic(title: string): string[] {
  const topic = tidy(title).replace(/[.?!]+$/, "");
  return [
    `What happened to you personally with this: “${topic}”?`,
    "What surprised you most, or what would you do differently now?",
    "One practical tip from your own experience that a viewer could use.",
  ];
}

export function parseOwnerQuestions(raw: unknown): OwnerQuestions | null {
  const d = raw as Partial<OwnerQuestions> | null;
  if (!d || !Array.isArray(d.questions)) return null;
  const questions = d.questions.filter((q): q is string => typeof q === "string" && q.trim().length > 0).map(tidy).slice(0, MAX_QUESTIONS);
  if (questions.length === 0) return null;
  return {
    questions,
    note: typeof d.note === "string" ? d.note : "",
    answered: d.answered === true,
    source: d.source === "ai" || d.source === "topic" ? d.source : "draft",
  };
}

// Reads a model's reply: {"questions": ["...", ...]}.
export function parseAiQuestions(text: string): string[] {
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return [];
  try {
    const data = JSON.parse(match[0]) as { questions?: unknown };
    return Array.isArray(data.questions)
      ? data.questions.filter((q): q is string => typeof q === "string" && q.trim().length > 5).map(tidy).slice(0, MAX_QUESTIONS)
      : [];
  } catch {
    return [];
  }
}

// The title an answer is filed under in Personal knowledge (at most 120 characters).
export function knowledgeTitle(question: string): string {
  const q = tidy(question).replace(/[.:]+$/, "");
  return q.length <= 120 ? q : `${q.slice(0, 117).replace(/\s+\S*$/, "")}…`;
}

// The note the writer gets with the rewrite.
export function answersNote(pairs: { question: string; answer: string }[], unanswered: string[]): string {
  const lines = [
    "The creator answered the open questions about their own experience. Their answers are also in verified personal knowledge. Replace every placeholder and bracket with these real details, use them naturally in the creator's voice, and remove the [Owner: ...] note.",
    ...pairs.map((p) => `Q: ${p.question}\nA: ${p.answer}`),
  ];
  if (unanswered.length > 0) lines.push(`Not answered (leave these parts out rather than invent anything): ${unanswered.join("; ")}`);
  return lines.join("\n\n").slice(0, 2000);
}
