// When a post fails review because it needs the owner's own experience, the
// owner is asked short questions instead. The writer never invents personal
// facts: it leaves blanks in square brackets and, usually, a note such as
// "[Owner: please confirm these before recording. 1) The city you moved from.
// 2) Your commute: ...]". Those become the questions. The answers are saved
// as verified personal knowledge, so every later post can use them too, and
// the post is rewritten with them. Pure and tested.

export const OWNER_QUESTIONS_ACTION = "content.owner_questions";
export const OWNER_ANSWER_TAG = "answered-for-a-post";
// Few questions per post: the owner answers in seconds, the rest is written
// in general terms.
export const MAX_QUESTIONS = 4;
// Tag on a confirmed fact whose wording began as a suggested answer.
export const SUGGESTED_ANSWER_TAG = "suggested-answer";

export type OwnerQuestions = {
  questions: string[];
  // What not to share (from the writer's note), shown above the questions.
  note: string;
  answered: boolean;
  source: "draft" | "ai" | "topic";
  // Suggested answers, one per question ("" where there is none), drafted
  // from the owner's verified personal knowledge and what is typical of their
  // life. Only a suggestion: nothing is saved or used until the owner
  // confirms it, edited or not.
  suggestions?: string[];
  // When the suggestions were last drafted, so they can be drafted again once
  // the owner's Personal knowledge has grown (an answer given on another post).
  suggestedAt?: string;
  // Closed without answers: the owner chose "Write without my details".
  skipped?: boolean;
  // Questions already answered by verified Personal knowledge: taken off the
  // owner's list and used when the post is rewritten.
  known?: { question: string; answer: string }[];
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
  const seen = new Set<string>();
  for (const match of text.matchAll(/\[([^\]\n]{1,200})\]/g)) {
    const inside = strip(match[1]);
    // Notes for the editor or the camera are not questions.
    if (DIRECTIVE.test(inside) || /^https?:/i.test(inside)) continue;
    // The numbered owner note is handled above.
    if (/^owner\s*:/i.test(inside) && /\d\)\s/.test(inside)) continue;
    // "OWNER TO CONFIRM: a hint", "OWNER RANGE: S$X to S$Y", or a plain blank.
    const labelled = /^owner[\w\s]*?(?::|$)\s*(.*)$/i.exec(inside);
    const hint = strip(labelled ? labelled[1] : inside);
    const sentence = sentenceAround(text, match.index ?? 0, match[0].length);
    const blanksInSentence = (sentence.match(/___/g) ?? []).length;
    const ask =
      !sentence || sentence === "___"
        ? capital(hint)
        : blanksInSentence > 1 && hint
          ? `${capital(hint)} (in: “${sentence.replace(/[.!?]+$/, "")}”)`
          : hint && !sentence.includes(hint)
            ? `${sentence.replace(/[.!?]+$/, "")} (${hint})`
            : sentence;
    if (!ask || ask.length < 3) continue;
    const key = ask.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    blanks.push(ask);
  }
  return { asks, note: rules.join(". "), blanks };
}

// Square-bracket notes meant for the editor, the camera or the publisher.
const DIRECTIVE = /^(draft|on screen|on-screen|b-roll|broll|visual|shot|cut|sfx|music|text on screen|caption|note|editor|thumbnail|cover|title card|pause|beat|slide|hook|cta|intro|outro|scene|graphic|transition|sound|voiceover|vo|screen|screenshot|zoom|close-up|text overlay|overlay|sticker|emoji)\b/i;

// The sentence a blank sits in, with every blank in it shown as "___".
function sentenceAround(text: string, start: number, length: number): string {
  const before = text.slice(0, start);
  const after = text.slice(start + length);
  const from = Math.max(before.lastIndexOf("\n"), before.search(/[.!?](?=[^.!?]*$)/) >= 0 ? before.search(/[.!?](?=[^.!?]*$)/) : -1) + 1;
  const toMatch = /[.!?\n]/.exec(after);
  const to = toMatch ? toMatch.index + 1 : after.length;
  const sentence = `${before.slice(from)}[[BLANK]]${after.slice(0, to)}`;
  return tidy(sentence.replace(/\[\[BLANK\]\]/, "___").replace(/\[[^\]\n]{1,200}\]/g, "___"));
}

const capital = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

// The questions a draft asks of the owner: its numbered points when it has
// them, else its blanks.
export function questionsFromDraft(text: string): { questions: string[]; note: string } {
  const gaps = draftGaps(text);
  const questions = (gaps.asks.length > 0 ? gaps.asks : gaps.blanks.map((b) => capital(b))).filter((q) => !isLookupQuestion(q)).slice(0, MAX_QUESTIONS);
  return { questions, note: gaps.note };
}

// Whether a failed post failed for want of the owner's own details: it has
// blanks for them, or the reviewers said its personal parts are missing.
export function needsOwnerDetails(text: string, issues: string[], title = ""): boolean {
  const gaps = draftGaps(text);
  if (gaps.asks.length > 0 || gaps.blanks.length > 0) return true;
  // A topic about the owner's own life ("what I expected", "my commute").
  if (firstPersonTitle(title)) return true;
  return issues.some((issue) => OWNER_INPUT_ISSUE.test(issue));
}

// A topic about the owner's own life ("what I expected", "my commute").
export function firstPersonTitle(title: string): boolean {
  return /\b(I|I'm|I've|I'd)\b/.test(title) || /\b(my|me|mine)\b/i.test(title);
}

// Review points that only the owner can resolve: the draft holds blanks for
// them, or the post promises their own test, story or experience.
const OWNER_INPUT_ISSUE =
  /placeholder|fill-in template|is a template|no (confirmed )?personal|personal (detail|experience|lesson|story|moment)|first-hand|own experience|real experience|confirmed personal|(real|actual|recorded) test|test (has been|is) recorded|observed (result|output)|no test result|until (a|the) (real )?test|not publishable until/i;

// Blanks the writer left for the owner: a bracketed note addressed to them,
// a placeholder in capitals such as "[TOOL NAME]" or "[OBSERVED RESULT]", or
// a "___" line. Notes for the editor or camera ("[ON SCREEN: ...]") do not
// count. Stricter than draftGaps, which reads questions out of a draft that
// has already failed; this decides whether a fresh draft can be reviewed at all.
export function ownerPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\[([^\]\n]{1,200})\]/g)) {
    const inside = strip(match[1]);
    if (DIRECTIVE.test(inside) || /^https?:/i.test(inside)) continue;
    const addressed = /^(owner|your|insert|add|fill|tbc|tbd|confirm|placeholder)\b/i.test(inside);
    const capitals = /^[A-Z0-9][A-Z0-9 _/&'’,.$-]{2,80}$/.test(inside) && /[A-Z]{3}/.test(inside);
    if (addressed || capitals) found.push(inside);
  }
  if (/_{3,}/.test(text)) found.push("___");
  return [...new Set(found)];
}

// Whether another rewrite can succeed without the owner. Rewriting a post
// that needs the owner's own test or story only pays for drafts that fail
// again, so the loop stops and the owner is asked instead.
export function ownerInputNeeded(title: string, issues: string[], critical: string[]): boolean {
  if (issues.some((issue) => OWNER_INPUT_ISSUE.test(issue))) return true;
  // Invented experience in a post about the owner's own life cannot be fixed
  // by rewording; in any other post the rewrite simply drops it.
  return critical.includes("fabricated_experience") && firstPersonTitle(title);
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
  const given = Array.isArray(d.suggestions) ? (d.suggestions as unknown[]) : null;
  // Questions and their suggestions stay paired while empty and look-up
  // questions are dropped.
  const kept = (d.questions as unknown[])
    .map((q, i) => ({ q, s: given?.[i] }))
    .filter((p): p is { q: string; s: unknown } => typeof p.q === "string" && p.q.trim().length > 0 && !isLookupQuestion(p.q))
    .slice(0, MAX_QUESTIONS);
  const questions = kept.map((p) => tidy(p.q));
  // A closed record (answered, skipped, or answered from Personal knowledge)
  // is kept even with no questions left: it is what stops a post asking twice.
  if (questions.length === 0 && d.answered !== true) return null;
  const offered = given ? kept.map((p) => p.s) : null;
  return {
    questions,
    note: typeof d.note === "string" ? d.note : "",
    answered: d.answered === true,
    source: d.source === "ai" || d.source === "topic" ? d.source : "draft",
    ...(offered ? { suggestions: kept.map((p) => (typeof p.s === "string" ? cleanSuggestion(p.s).slice(0, MAX_SUGGESTION) : "")) } : {}),
    ...(typeof d.suggestedAt === "string" ? { suggestedAt: d.suggestedAt } : {}),
    ...(d.skipped === true ? { skipped: true } : {}),
    ...(Array.isArray(d.known)
      ? {
          known: (d.known as unknown[])
            .filter((k): k is { question: string; answer: string } => typeof (k as { question?: unknown })?.question === "string" && typeof (k as { answer?: unknown })?.answer === "string")
            .slice(0, 20),
        }
      : {}),
  };
}

const MAX_SUGGESTION = 800;

// The request for suggested answers. The owner's verified personal
// knowledge (in the writer's context) always wins; otherwise the answer is
// what is typical for the owner's life, in general words, so it reads true
// for them and is quick to correct where it is not.
export function suggestionPrompt(post: { title: string; hook: string | null; script: string | null }, asked: Pick<OwnerQuestions, "questions" | "note">): string {
  const excerpt = `${post.hook ?? ""}\n${post.script ?? ""}`.trim().slice(0, 1500);
  return [
    `The creator must answer short questions about their own life for the post “${post.title}”. Draft an answer to each one for them to review, correct and confirm.`,
    "Use, in this order: (1) the creator's verified personal knowledge in your context, which always wins; (2) what is typical and common for an Indian IT professional living and working in Singapore: everyday routines, MRT and bus commuting, hawker centres and food courts, renting an HDB flat or a condo room, costs given as rough ranges, office culture, keeping in touch with family in India by video calls, festivals and year-end away from home; (3) for a question about trying a free AI tool, what a careful first try of that kind of tool usually shows: what worked and what did not.",
    "Write only the creator's own words: never a note to them inside an answer (no “please confirm”, no “replace with your own”).",
    "Answer every question, in the first person as the creator, in one or two plain sentences, so they only need to check and correct. Prefer “usually”, “about” and ranges to exact figures; a typical cost may be given as a range (for example a hawker meal at about S$5 to S$8). Where a question asks for a moment, a mistake, a surprise or an example, give the most typical one for someone in their position, written plainly, so they can keep it or replace it with their own. Never name an employer, a colleague, a street, a building, an estate or a school, and give no exact salary, address or ID number. Never contradict the personal knowledge. Give an empty string only for a fact that is unique to the creator and not in their personal knowledge: the city or town they came from, and the month or year they moved.",
    asked.note ? `Leave out: ${asked.note}` : "",
    STUDIO_FACTS,
    excerpt ? `The post so far:\n${excerpt}` : "",
    `Questions:\n${asked.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
    `Reply with only a JSON object: {"answers": [string], "known": [number]} with exactly ${asked.questions.length} answers in the same order. "known" lists the numbers of the questions whose answer is stated in the creator's verified personal knowledge itself (not a typical guess); those are answered from it without asking them again.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// How the creator's own content studio (this app) works, for questions
// about their AI setup. Facts about the system, not about their life.
export const STUDIO_FACTS = [
  "How the creator's own content studio works (use for questions about their AI setup, review routine or approvals):",
  "- Separate AI agents: research (reads news and sources every day), a campaign strategist (suggests a month of campaigns), a writer, an independent critic that scores each draft out of 100 on a different model family from the writer, a fact checker (every number, price, date or rule needs a source), and a brand editor that checks the creator's written rules and banned words. Then a voiceover, slide images and the video with captions and a cover are made.",
  "- A draft needs 85 out of 100 with no blocking problem to reach the creator; otherwise it is rewritten with the reviewers' points, up to three times. Posts that need the creator's own experience come to them as short questions instead, and the answers are saved for future posts.",
  "- Nothing is published without the creator's approval. They review the script, voice and video together, approve, and the post is scheduled to YouTube, Instagram and Facebook. They can send a post back with feedback or reject it, and rejection reasons teach future drafts.",
].join("\n");

// The suggested answers in a model's reply, one per question, or null.
export function parseSuggestedAnswers(text: string, count: number): string[] | null {
  return parseSuggestionReply(text, count)?.answers ?? null;
}

// A suggested answer is the creator's own words only: notes addressed to
// them ("Please confirm or replace with your own example") are removed, so
// they can never be saved as a fact.
export function cleanSuggestion(text: string): string {
  return tidy(
    text
      .split(/(?<=[.!?])\s+/)
      .filter((sentence) => !/^\(?\s*(please\s+)?(confirm|replace|edit|check|adjust|update|change)\b|\b(replace|swap) (it |this )?with your own\b|\bif (this|that) is not (true|right|accurate)\b|\bconfirm (this|it) (yourself|before)\b/i.test(sentence.trim()))
      .join(" ")
      .replace(/\s*\[(please |owner)[^\]]*\]\s*/gi, " "),
  ).replace(/\s+([.,;:!?])/g, "$1");
}

// The suggested answers and which questions personal knowledge already
// answers (indexes from 0), or null.
export function parseSuggestionReply(text: string, count: number): { answers: string[]; known: number[] } | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let data: unknown = null;
  for (let end = text.lastIndexOf("}"); end > start && data === null; end = text.lastIndexOf("}", end - 1)) {
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      data = null;
    }
  }
  const answers = (data as { answers?: unknown } | null)?.answers;
  if (!Array.isArray(answers)) return null;
  const out = Array.from({ length: count }, (_, i) => (typeof answers[i] === "string" ? cleanSuggestion(answers[i] as string).slice(0, MAX_SUGGESTION) : ""));
  if (!out.some(Boolean)) return null;
  const rawKnown = (data as { known?: unknown }).known;
  const known = Array.isArray(rawKnown) ? [...new Set(rawKnown.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= count && out[n - 1]).map((n) => n - 1))] : [];
  return { answers: out, known };
}

// Takes the questions personal knowledge already answers off a post's list.
// When none are left, the post needs nothing from the owner.
export function withKnownAnswers(asked: OwnerQuestions, answers: string[], known: number[]): OwnerQuestions {
  const knownSet = new Set(known);
  const keep = asked.questions.map((_, i) => i).filter((i) => !knownSet.has(i));
  const newlyKnown = known.map((i) => ({ question: asked.questions[i], answer: answers[i] }));
  return {
    ...asked,
    questions: keep.map((i) => asked.questions[i]),
    suggestions: keep.map((i) => asked.suggestions?.[i] || answers[i] || ""),
    known: [...(asked.known ?? []), ...newlyKnown],
    answered: asked.answered || keep.length === 0,
  };
}

// The answers the owner confirmed for one post, read from a form where each
// post's answers are named "a_<post id>_<question number>". Unanswered
// questions are listed apart, and an answer left exactly as suggested is
// marked so the saved fact records that it began as a suggestion.
export function answersFromForm(form: { get(name: string): unknown }, postId: string, asked: Pick<OwnerQuestions, "questions" | "suggestions">, legacyNames = false) {
  const pairs: { question: string; answer: string; suggested: boolean }[] = [];
  const unanswered: string[] = [];
  // Each answer is matched to its question by the question's own words when
  // the form carries them, so a question removed meanwhile (answered from
  // Personal knowledge) can never shift an answer onto the wrong question.
  const byText = new Map<string, string>();
  for (let n = 0; n < 20; n += 1) {
    const shown = form.get(legacyNames ? `answerq_${n}` : `aq_${postId}_${n}`);
    if (typeof shown !== "string" || !shown) continue;
    byText.set(tidy(shown), String(form.get(legacyNames ? `answer_${n}` : `a_${postId}_${n}`) ?? ""));
  }
  asked.questions.forEach((question, index) => {
    const raw = byText.size > 0 ? (byText.get(tidy(question)) ?? "") : String(form.get(legacyNames ? `answer_${index}` : `a_${postId}_${index}`) ?? "");
    const answer = raw.trim().slice(0, 2000);
    if (!answer) unanswered.push(question);
    else pairs.push({ question, answer, suggested: Boolean(asked.suggestions?.[index]) && tidy(answer) === tidy(asked.suggestions?.[index] ?? "") });
  });
  return { pairs, unanswered };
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
  lines.push("Any other blank or bracket: write that part in general terms or leave it out, never as the creator's own experience.");
  return lines.join("\n\n").slice(0, 2000);
}

// Whether a post's suggested answers should be drafted (again): it has none,
// or some are empty and Personal knowledge has grown since they were drafted
// (for example the owner gave their home city on another post), or the caller
// asks for every empty one to be tried again.
export function needsSuggestions(asked: OwnerQuestions, knowledgeAt: string | null, force = false): boolean {
  if (asked.answered) return false;
  const given = asked.suggestions ?? [];
  if (!given.some(Boolean)) return true;
  // Never checked against Personal knowledge yet, or it has grown since: an
  // answer given on another post may answer this one too.
  if (!asked.suggestedAt) return true;
  if (knowledgeAt !== null && knowledgeAt > asked.suggestedAt) return true;
  return force && asked.questions.some((_, i) => !given[i]);
}

// How the app treats posts that need the owner's own life:
// "essential": the writer turns such a post into an honest general guide when
//   the facts are not on record, and only a post that promises the owner's
//   own test or story asks them (a few short questions);
// "never": nothing is ever asked; every such post is written in general terms.
export const PERSONAL_QUESTIONS_ACTION = "brand.personal_questions";
export type PersonalQuestionsMode = "essential" | "never";
// By default only posts titled as the owner's own story may ask (once);
// every other post is general. "Never" switches asking off altogether.
export function parsePersonalQuestionsMode(raw: unknown): PersonalQuestionsMode {
  return (raw as { mode?: unknown } | null)?.mode === "never" ? "never" : "essential";
}

// The writer's rule for details only the owner could give.
export function personalDetailsRule(mode: PersonalQuestionsMode): string {
  const general =
    "If the topic needs the creator's own memory, test, numbers or opinion and it is not in their verified personal knowledge, do not invent it and do not leave blanks or questions: write the post honestly in general terms (what people in their position usually find, how to do it, what to check), never claiming it happened to the creator, and give it a fitting title in a \"title\" field when the given one promises their own story (for example “What newcomers miss most at year-end” instead of “What I miss most”).";
  const dates =
    " Dates: an official rule, fee or figure from a source is given “as of” the source's date (or today's month when it has none); never leave a blank for when a source was checked. A fact from personal knowledge marked as one that can change is given with its recorded month.";
  return mode === "never"
    ? `Personal details: ${general} This applies to every post.${dates}`
    : `Personal details: ${general} Only when the post's own title is about the creator (written in the first person, such as “My first weeks…” or “I tested…”) may you leave a short blank in square brackets for each missing detail (at most ${MAX_QUESTIONS}), such as [OWNER TO CONFIRM: the year you moved]; every other post is general.${dates}`;
}

// The note for a post the owner chose to have written without their details.
export const WITHOUT_DETAILS_NOTE =
  "Write this without the creator's own details: they chose not to add them. Remove every blank, bracket and [Owner: ...] note. Make it an honest, useful general post for the audience (what people in their position usually find, how to do it, what to check), never claiming any of it happened to the creator, and give it a fitting title in a \"title\" field if the current one promises their own story or test.";

// A question that asks the creator to look something up ("check the MOM page
// and tell me the date you checked it"). Sources are the app's job, and the
// answer would only be true for one post, so such questions are not asked.
export function isLookupQuestion(question: string): boolean {
  return /\b(check|look up|look at|visit|open|confirm)\b[^.?]*\b(page|website|site|link|portal|source|gov\.sg|mom)\b|date you (checked|looked|visited|confirmed)|when you (checked|looked|visited)/i.test(question);
}

// A fact that can change with time: a price, cost, fee, salary, rule or
// anything stated as true "now". Saved with that mark, it is only used with
// its date ("as of Nov 2026") and dropped once it is a year old, so a later
// post never repeats an old figure as if it were current.
export const TIME_SENSITIVE_TAG = "time-sensitive";
export const KNOWLEDGE_FRESH_MONTHS = 12;
export function isTimeSensitive(question: string, answer: string): boolean {
  const text = `${question} ${answer}`;
  return /S\$|US\$|\$\s?\d|₹|\bRs\.?\s?\d|\bINR\b|\bSGD\b|\bprice|\bcost|\brent\b|\bfee|\bsalary|\bpay\b|\bwage|\brule|\bpolicy|\brequirement|\bquota|\blevy|\bcurrently\b|\bthese days\b|\bright now\b|\bat the moment\b|\bthis year\b|\bper cent\b|\d\s?%|\bversion\b|\bfree (tier|plan)\b|\b(the|this|which) (free )?(ai )?(tool|app|chatbot|model)\b/i.test(text);
}

// Whether a post promises the creator's own story or test: its title is in
// the first person ("My first weeks at work"), or its angle or campaign says
// so ("one everyday task, honestly tested"). Only such posts may ever ask the
// owner; every other post is written from Personal knowledge and general
// facts, however the reviewers word their comments.
// Only the post itself decides: a campaign's description ("lived
// experience", "honestly tested") describes the series, not each post, and
// made every post in it ask. A post is personal when its own title is about
// the creator, or its own angle says plainly that they tested or tried it.
const OWN_ANGLE = /\b(I|we) (tested|tried)\b|\bmy own (test|story|experience)\b/i;
export function promisesOwnStory(title: string, context: (string | null | undefined)[] = []): boolean {
  const angle = context[0] ?? "";
  return firstPersonTitle(title) || OWN_ANGLE.test(angle);
}

// ---------------------------------------------------------------- answer once
// Several posts often ask for the same fact in different words ("When did you
// move?", "Which year did you arrive?"). These are grouped, so the owner
// answers each fact once and every post that asked it is filled in.
export const COMMON_QUESTIONS_ACTION = "content.common_questions";
export type OpenQuestion = { postId: string; postTitle: string; question: string; suggestion: string };
export type CommonGroup = { question: string; suggestion: string; items: { postId: string; question: string }[] };

// A key for the set of open questions, so grouping is only redone when it changes.
export function questionSetKey(list: Pick<OpenQuestion, "postId" | "question">[]): string {
  const text = list.map((q) => `${q.postId}|${tidy(q.question).toLowerCase()}`).sort().join("\n");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return `${list.length}:${hash.toString(16)}`;
}

export function commonQuestionsPrompt(list: OpenQuestion[]): string {
  return [
    "Below are questions waiting for one creator, each from a different post. Many ask for the same fact in different words. Group the questions that ask for the same fact about the creator, so they answer it once.",
    "Only make a group when its questions come from at least two different posts and one answer would truly answer every question in it. For each group write one short, neutral question that covers them all.",
    "Never group questions about a particular test, tool, sample, result, verdict or recording: each post's test is a different one, so its answer belongs to that post only. Group only lasting facts about the creator's own life, habits, history and views.",
    `Questions:\n${list.map((q, i) => `${i + 1}. [${q.postTitle.slice(0, 60)}] ${q.question}`).join("\n")}`,
    'Reply with only a JSON object: {"groups": [{"question": string, "items": [number]}]}',
  ].join("\n\n");
}

export function parseCommonGroups(text: string, list: OpenQuestion[]): CommonGroup[] {
  const start = text.indexOf("{");
  if (start === -1) return [];
  let data: unknown = null;
  for (let end = text.lastIndexOf("}"); end > start && data === null; end = text.lastIndexOf("}", end - 1)) {
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      data = null;
    }
  }
  const groups = (data as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups)) return [];
  const used = new Set<number>();
  const out: CommonGroup[] = [];
  for (const g of groups as { question?: unknown; items?: unknown }[]) {
    if (typeof g?.question !== "string" || !Array.isArray(g.items)) continue;
    // A question about one post's own test can never be answered for all.
    if (TEST_SPECIFIC.test(g.question)) continue;
    const idx = [...new Set(g.items.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= list.length && !used.has(n - 1)).map((n) => n - 1))];
    const posts = new Set(idx.map((i) => list[i].postId));
    if (posts.size < 2) continue;
    idx.forEach((i) => used.add(i));
    out.push({
      question: tidy(g.question).slice(0, 240),
      suggestion: cleanSuggestion(idx.map((i) => list[i].suggestion).find(Boolean) ?? ""),
      items: idx.map((i) => ({ postId: list[i].postId, question: list[i].question })),
    });
  }
  return out.slice(0, 20);
}

// Questions about a particular test, tool or result, which differ per post.
const TEST_SPECIFIC = /\b(the|this|your|each) test\b|\bin the test\b|\btested\b|\bwhich (free )?(ai )?tool\b|\bthe tool\b|\bsample (task|message|document)\b|\bwhat did the ai\b|\bthe ai (output|result)\b|\bverdict\b|\brecord(ed)? the test\b|\bscreenshots?\b|\bscreen recording\b/i;

// The stored groups, kept only for questions still waiting, and only while a
// group still spans two posts or more.
export function liveGroups(groups: CommonGroup[], open: Pick<OpenQuestion, "postId" | "question">[]): CommonGroup[] {
  const waiting = new Set(open.map((q) => `${q.postId}|${tidy(q.question)}`));
  return groups
    .filter((g) => !TEST_SPECIFIC.test(g.question))
    .map((g) => ({ ...g, suggestion: cleanSuggestion(g.suggestion ?? ""), items: g.items.filter((it) => waiting.has(`${it.postId}|${tidy(it.question)}`)) }))
    .filter((g) => new Set(g.items.map((it) => it.postId)).size >= 2);
}

export function parseCommonQuestions(raw: unknown): { key: string; groups: CommonGroup[] } | null {
  const d = raw as { key?: unknown; groups?: unknown } | null;
  if (!d || typeof d.key !== "string" || !Array.isArray(d.groups)) return null;
  const groups = (d.groups as CommonGroup[]).filter((g) => typeof g?.question === "string" && Array.isArray(g.items));
  return { key: d.key, groups };
}

// ------------------------------------------------------ facts posts are missing
// The one list on Needs me: every fact the waiting posts still need, each
// shown once. A fact asked by several posts (in any wording) is one row
// naming those posts; a question only one post asks (such as its own test's
// result) is a row labelled with that post.
export type MissingFact = { question: string; suggestion: string; items: { postId: string; question: string }[]; posts: string[]; shared: boolean };

export function missingFacts(open: OpenQuestion[], groups: CommonGroup[]): MissingFact[] {
  const titleOf = new Map(open.map((q) => [q.postId, q.postTitle]));
  const live = liveGroups(groups, open);
  const covered = new Set(live.flatMap((g) => g.items.map((it) => `${it.postId}|${tidy(it.question)}`)));
  const shared: MissingFact[] = live
    .map((g) => ({ question: g.question, suggestion: g.suggestion, items: g.items, posts: [...new Set(g.items.map((it) => titleOf.get(it.postId) ?? "a post"))], shared: true }))
    .sort((a, b) => b.posts.length - a.posts.length);
  const single: MissingFact[] = open
    .filter((q) => !covered.has(`${q.postId}|${tidy(q.question)}`))
    .map((q) => ({ question: q.question, suggestion: cleanSuggestion(q.suggestion), items: [{ postId: q.postId, question: q.question }], posts: [q.postTitle], shared: false }));
  return [...shared, ...single];
}

// The Personal knowledge title for a fact. A question one post asks about its
// own test is named after that post, so two posts' tests never overwrite
// each other's facts.
export function factTitle(question: string, posts: string[]): string {
  const base = knowledgeTitle(question);
  return posts.length === 1 && TEST_SPECIFIC.test(question) ? `${posts[0].slice(0, 60)}: ${base}`.slice(0, 120) : base;
}

// Words that carry the meaning of a question (no "what", "your", "did"...).
const STOP = new Set("a an the and or of to in on at for with by from about as is are was were be been do does did done have has had you your yours i me my we our what which when where who whom why how how's whats roughly about just one any some this that these those there it its if so than then would could should can will please share tell us more give describe explain enough".split(" "));
const meaningWords = (text: string) => new Set(tidy(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

// A saved answer (its title is the question it answered) that clearly answers
// this question too, or null. Deliberately strict: most of the question's
// meaning words must appear in the saved question.
export function matchSavedAnswer(question: string, saved: { title: string; body: string }[]): { title: string; body: string } | null {
  const want = meaningWords(question);
  if (want.size < 2) return null;
  let best: { title: string; body: string } | null = null;
  let bestScore = 0;
  for (const fact of saved) {
    const have = meaningWords(fact.title);
    if (have.size === 0) continue;
    const shared = [...want].filter((w) => have.has(w)).length;
    const score = shared / Math.max(want.size, have.size);
    if (score > bestScore) {
      bestScore = score;
      best = fact;
    }
  }
  return bestScore >= 0.6 ? best : null;
}
