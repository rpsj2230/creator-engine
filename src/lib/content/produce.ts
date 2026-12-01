import { EXPLAINER_METHOD, explainerFormatNote, explainerNotes } from "@/lib/campaigns/explainers";
import type { GatewayResult } from "@/lib/ai/gateway";
import { agreeWithNarrator, narratorNote } from "@/lib/media/hindi-gender";
import {
  decide,
  extractJson,
  MAX_ATTEMPTS,
  parseBrandCheck,
  parseCriticReview,
  parseFactCheck,
  RUBRIC,
  type CriticReview,
} from "./quality";
import { lintDraft, lintFeedback, type LintResult } from "./lint";
import { ownerInputNeeded, ownerPlaceholders, personalDetailsRule, promisesOwnStory, type PersonalQuestionsMode } from "./owner-questions-core";
import { exemplarsFor, exemplarText, normalizeFormat, scaffoldText } from "./templates";
import type { Playbook } from "./playbook";
import { seriesOf, seriesWriteRule } from "./series";
import { applyContest, hookContestPrompt, parseContest } from "./hook-contest";
import { isTechnical } from "@/lib/media/visual-plan";

// `title` is set only when the writer retitled the post (for example to drop
// "I" from a topic written as a general guide).
export type Draft = { hook: string; script: string; caption: string; hashtags: string[]; mediaIds: string[]; title?: string };
export type MediaItem = { id: string; kind: string; title: string; description: string | null; tags: string[] };
export type Brief = {
  title: string;
  pillar: string;
  format: string;
  language: string;
  angle: string | null;
  sources: { title: string; url: string; date: string | null }[];
  campaign?: CampaignBrief | null;
  media?: MediaItem[];
  styleExamples?: string[];
  // Lessons from the brand's own history (recurring review problems, the
  // owner's rejection reasons), so the same mistakes are not repeated.
  lessons?: string[];
  // What this audience watches longest, from the published posts' results (results-core.ts).
  results?: string;
  // The brand's own hook formulas, structures and examples, when it has edited
  // them; the built-in ones are used otherwise.
  playbook?: Pick<Playbook, "hooks" | "structures" | "examples">;
  // The brand's voice from the Brand Kit, as text for the writer, and the
  // words it never uses (also enforced by the quality check).
  brandVoice?: string;
  avoidWords?: string[];
  // Whose voice will read the post aloud. In Hindi a speaker's own verbs
  // differ for a man and a woman, so the writer is told, and the draft is
  // matched to the voice afterwards as well.
  narrator?: "male" | "female" | null;
  revisionNote?: string | null;
  // Whether a post that needs the owner's own life may ask them (Settings).
  personalQuestions?: PersonalQuestionsMode;
  // Today's date (YYYY-MM-DD), so figures are given "as of" a real month.
  today?: string;
};

export type CampaignBrief = {
  name: string;
  brief: string | null;
  objective: string | null;
  audience: string | null;
  keyPoints: string | null;
  examples: string | null;
  avoidNotes: string | null;
  callToAction: string | null;
};

// Technical posts are taught, not described: the structure good teachers and
// the best explainer channels use. The video draws its numbers, steps and
// comparisons on screen, so they are said plainly.
export const TEACHING = EXPLAINER_METHOD;

// How long and how structured each format should be, so even small models aim right.
export function formatTarget(format: string): string {
  switch (format) {
    case "short_video":
      return "A spoken script of 95 to 135 words (about 40 to 55 seconds): short videos that hold attention to the end do best. The first sentence is the hook (under 14 words), with no warm-up before it. Every sentence earns its place: a new point or a new picture every sentence or two, no filler, no repeating the hook. Include two or three concrete details (a real place, a price with its unit and date, a practical step, or a common mistake). Finish with the call to action.";
    case "long_video":
      return "A spoken script of 1,000 to 1,400 words (about 6 to 9 minutes) for a regular, landscape YouTube video (not a Short). Structure: the hook in the first 15 seconds (a question, a surprising fact or a result, no greeting), then one line on what the viewer will get; then 3 to 5 chapters, each starting on its own line as \"Chapter: <a short title>\" (these become the video's chapters on YouTube and its chapter cards), each with one concrete worked example, a real place or number with its date, or a common mistake; then a three-point recap; then the call to action (subscribe, and watch the related Short). Short spoken sentences, no lists read out as symbols, no filler, and a new point every few sentences so viewers stay to the end.";
    case "carousel":
      return "6 to 8 slides, never more than 8: the whole point or concept finishes within them. Each slide is one short point, written on its own line and separated by a line containing only ---. Slide one is the hook; the last slide is the call to action. To show a process, write its 3 to 6 steps on one line joined by arrows (\"Load → Clean → Chunk → Embed → Store\"): that slide is drawn as a diagram.";
    case "image":
      return "One striking headline line, then a caption of two to three sentences.";
    case "text":
      return "A post of 250 to 400 words with a clear opening line, short paragraphs and one concrete example.";
    default:
      return "A clear, specific piece of about 150 words.";
  }
}

// Failures that a later attempt can succeed at: free quota used up, a provider
// down or slow. Content problems are not retried this way.
export function isRetryable(detail: string): boolean {
  return /no .*model is available|http 429|\brate limit|\bquota\b|timed out|could not reach|http 5\d\d/i.test(detail);
}
export type ReviewRecord = {
  attempt: number;
  // "linter" is the deterministic, no-AI quality check.
  // "hook_contest" records which opening won; it carries no score.
  reviewer: "critic" | "fact_checker" | "brand_editor" | "linter" | "hook_contest";
  model: string;
  score: number | null;
  breakdown: Record<string, number>;
  issues: string[];
  blocking: boolean;
};
// "needs_owner": the post cannot be finished without the owner's own details
// (the draft has blanks for them, or the reviewers asked for their real test
// or story). The loop stops there instead of paying for rewrites that would
// fail again; the owner is asked short questions and the post is rewritten
// with the answers. Its score is null when no reviewer has seen it.
export type ProduceResult =
  | { ok: true; outcome: "eligible" | "revise" | "reject"; draft: Draft; drafts: Draft[]; score: number; blocking: boolean; attempts: number; reviews: ReviewRecord[]; summary: string }
  | { ok: true; outcome: "needs_owner"; draft: Draft; drafts: Draft[]; score: number | null; blocking: boolean; attempts: number; reviews: ReviewRecord[]; summary: string }
  | { ok: false; stage: string; detail: string; drafts: Draft[]; reviews: ReviewRecord[] };

// How hard a Claude model thinks before answering (other providers ignore
// it). Checking work needs less than writing it, and thinking is most of
// what a call costs.
export type Effort = "low" | "medium" | "high";

export type RunAgent = (request: {
  agentKey: string;
  task: string;
  input: string;
  excludeFamilies?: string[];
  maxTokens?: number;
  effort?: Effort;
  // The opening part of `input` that repeats across calls (the brief), which
  // Claude can keep cached so the repeats cost a twentieth of the price.
  cachePrefix?: string;
}) => Promise<GatewayResult>;

export type ProduceOptions = {
  // Run the deterministic quality linter on every draft (default on).
  lint?: boolean;
  // Writer candidates on the first attempt; a second is only requested when
  // the first has lint issues, so a clean first draft costs nothing extra.
  candidates?: number;
  // When the work must be finished (milliseconds since 1970). A hosted job is
  // cut off without warning when its time is up, and everything it had done
  // would be lost. With this, a revision is only started if there is time to
  // finish it; otherwise the best reviewed draft so far is returned.
  deadline?: number;
  // The hook contest on the first draft (default on).
  hookContest?: boolean;
};

const rubricText = (Object.keys(RUBRIC) as (keyof typeof RUBRIC)[]).map((k) => `"${k}" (0-${RUBRIC[k].max}, ${RUBRIC[k].label})`).join(", ");

export function briefText(brief: Brief) {
  const sources = brief.sources.length
    ? brief.sources.map((s) => `- ${s.title} | ${s.url}${s.date ? ` | ${s.date}` : ""}`).join("\n")
    : "None supplied. Make no factual claims that would need a source; keep to explanation and the owner's recorded experience.";
  const c = brief.campaign;
  const campaign = c
    ? [
        `Campaign: ${c.name}`,
        c.objective ? `Objective: ${c.objective}` : null,
        c.audience ? `Who it is for: ${c.audience}` : null,
        c.brief ? `Brief: ${c.brief}` : null,
        c.keyPoints ? `Must cover: ${c.keyPoints}` : null,
        c.examples ? `Examples and local details to use: ${c.examples}` : null,
        c.avoidNotes ? `Avoid: ${c.avoidNotes}` : null,
        c.callToAction ? `Call to action: ${c.callToAction}` : null,
      ]
        .filter(Boolean)
        .join("\n") + "\n"
    : "";
  const media = brief.media && brief.media.length
    ? `Media available from the owner's library (use only if it fits; refer to them only by these ids):\n${brief.media
        .map((m) => `- id ${m.id} | ${m.kind} | ${m.title}${m.description ? ` | ${m.description}` : ""}${m.tags.length ? ` | tags: ${m.tags.join(", ")}` : ""}`)
        .join("\n")}`
    : "No owner media is attached. Do not describe any photo or video of the owner.";

  // The brand's own approved posts are the best style guide; until there are
  // some, the seeded library supplies high-quality examples so even a small
  // model has something concrete to match.
  // Briefs may say "short video"; the format rules are keyed on "short_video".
  const fmt = normalizeFormat(brief.format);
  const own = brief.styleExamples && brief.styleExamples.length > 0;
  const examples = own ? (brief.styleExamples as string[]) : exemplarsFor(brief.pillar, fmt, brief.language, 2, brief.playbook?.examples).map(exemplarText);
  // With every example switched off there is simply no reference section.
  const style =
    examples.length === 0
      ? ""
      : `${own ? "Style references from this brand's approved posts (match the voice and rhythm; do not copy wording)" : "Style references (examples of the quality, voice and structure to match; do not copy their wording or topics)"}:\n` +
        examples.map((e, i) => `Reference ${i + 1}:\n${e}`).join("\n\n");

  const lessons =
    brief.lessons && brief.lessons.length > 0
      ? `\n\nLessons from this brand's past reviews (do not repeat these problems):\n${brief.lessons.map((l) => `- ${l}`).join("\n")}`
      : "";

  return `Topic: ${brief.title}
Pillar: ${brief.pillar}
Format: ${brief.format}
Language: ${brief.language}
Today: ${brief.today ?? new Date().toISOString().slice(0, 10)}
${narratorNote(brief.narrator, brief.language) ? `${narratorNote(brief.narrator, brief.language)}\n` : ""}Format target: ${formatTarget(fmt)}${isTechnical(brief.pillar, brief.title) && fmt !== "image" ? `\n${[TEACHING, explainerFormatNote(fmt), explainerNotes(brief.title, brief.angle)].filter(Boolean).join("\n")}` : ""}
${brief.angle ? `Angle: ${brief.angle}\n` : ""}${campaign}Sources:
${sources}

${media}

${scaffoldText(fmt, brief.title, brief.playbook)}

${style}${lessons}${brief.results ? `\n\n${brief.results}` : ""}${seriesWriteRule(brief.title) ? `\n\n${seriesWriteRule(brief.title)}` : ""}${brief.brandVoice ? `\n\n${brief.brandVoice}` : ""}

Quality rules: use specific, verifiable details rather than generic phrases; never invent personal experiences, prices or statistics; avoid filler such as "in today's fast-paced world" or "unlock the power of"; every point must help the viewer act or understand something new.

${personalDetailsRule(brief.personalQuestions ?? "essential")}`;
}

export function parseDraft(text: string): Draft | null {
  const data = extractJson(text);
  if (!data || typeof data.script !== "string" || data.script.trim() === "") return null;
  // Small models sometimes return hashtags as one string; accept that too.
  const rawTags: unknown[] = Array.isArray(data.hashtags) ? data.hashtags : typeof data.hashtags === "string" ? data.hashtags.split(/[\s,]+/) : [];
  const rawMedia: unknown[] = Array.isArray(data.media) ? data.media : Array.isArray(data.mediaIds) ? data.mediaIds : [];
  return {
    hook: typeof data.hook === "string" ? data.hook.trim() : "",
    script: data.script.trim(),
    caption: typeof data.caption === "string" ? data.caption.trim() : "",
    hashtags: rawTags.filter((h): h is string => typeof h === "string").map((h) => h.replace(/^#/, "").trim()).filter(Boolean).slice(0, 15),
    mediaIds: rawMedia.filter((m): m is string => typeof m === "string").slice(0, 10),
    ...(typeof data.title === "string" && data.title.trim().length >= 4 ? { title: data.title.replace(/\s+/g, " ").trim().slice(0, 150) } : {}),
  };
}

const draftText = (d: Draft) => `${d.title ? `TITLE: ${d.title}\n\n` : ""}HOOK: ${d.hook}\n\nSCRIPT:\n${d.script}\n\nCAPTION:\n${d.caption}\n\nHASHTAGS: ${d.hashtags.map((h) => `#${h}`).join(" ")}`;

const repairPrompt = (reply: string) =>
  `The reply below was meant to be a single JSON object but could not be read. Return ONLY the corrected JSON object with the same content — no commentary, no code fences.\n\nReply:\n${reply.slice(0, 24000)}`;

type Written = { ok: true; draft: Draft; family: string } | { ok: false; detail: string };

// Asks the scriptwriter for a draft. A reply that is not valid JSON (common with
// small models) gets one repair request before it is treated as a failure.
async function writeOnce(run: RunAgent, attempt: number, input: string, brief: Pick<Brief, "narrator" | "language" | "format">, cachePrefix?: string): Promise<Written> {
  // A long video's script is about ten times a Short's: room for all of it.
  const room = normalizeFormat(brief.format) === "long_video" ? 6000 : 1800;
  const writer = await run({ agentKey: "scriptwriter", task: attempt === 1 ? "write_script" : "revise_script", maxTokens: room, input, cachePrefix });
  if (!writer.ok) return { ok: false, detail: writer.detail };
  let draft = parseDraft(writer.text);
  if (!draft) {
    const fix = await run({ agentKey: "scriptwriter", task: "repair_json", maxTokens: room, effort: "low", input: repairPrompt(writer.text) });
    if (fix.ok) draft = parseDraft(fix.text);
  }
  if (!draft) return { ok: false, detail: "The scriptwriter's reply was not usable." };
  // The speaker's own verbs are matched to the voice that will read them (Hindi only).
  draft = { ...draft, hook: agreeWithNarrator(draft.hook, brief.narrator, brief.language), script: agreeWithNarrator(draft.script, brief.narrator, brief.language) };
  return { ok: true, draft, family: writer.family };
}

type Asked<T> = { ok: true; value: T; model: string } | { ok: false; detail: string };

// Asks a reviewer for a JSON verdict, with one repair request for a malformed reply.
async function askReviewer<T>(
  run: RunAgent,
  request: Parameters<RunAgent>[0],
  label: string,
  parse: (text: string) => T | null,
): Promise<Asked<T>> {
  const first = await run(request);
  if (!first.ok) return { ok: false, detail: first.detail };
  let value = parse(first.text);
  if (!value) {
    const fix = await run({ ...request, task: `${request.task}_repair`, effort: "low", cachePrefix: undefined, input: repairPrompt(first.text) });
    if (fix.ok) value = parse(fix.text);
  }
  if (!value) return { ok: false, detail: `The ${label}'s reply was not usable.` };
  // A review by the writer's own model family is recorded as such.
  return { ok: true, value, model: first.independent === false ? `${first.model} (same model family as the writer; no other was answering)` : first.model };
}

type Evaluated = { draft: Draft; score: number; blocking: boolean; attempt: number; points: string[] };

const summaryFor = (e: Evaluated, attempts: number) =>
  `Score ${e.score}/100 after ${attempts} attempt${attempts === 1 ? "" : "s"}.${e.points.length ? ` Open points: ${e.points.join("; ")}` : ""}`.slice(0, 1500);

// Write, check, review independently, revise: at most three attempts. The agent
// runner is passed in so this logic can be tested without any AI provider.
//
// Quality does not rest on the model alone: every draft is run through the
// deterministic linter (which also auto-fixes mechanical issues), a mechanically
// broken draft is sent straight back without spending reviewer calls on it, and
// when attempts run out the best reviewed draft is returned, not merely the last.
export async function produceContent(brief: Brief, run: RunAgent, options: ProduceOptions = {}): Promise<ProduceResult> {
  const useLint = options.lint !== false;
  const candidates = Math.max(1, options.candidates ?? 2);
  const lintOpts = { format: normalizeFormat(brief.format), language: brief.language, hasSources: brief.sources.length > 0, avoidWords: brief.avoidWords };

  const drafts: Draft[] = [];
  const reviews: ReviewRecord[] = [];
  const evaluated: Evaluated[] = [];
  let feedback = "";

  // The brief opens every writer and reviewer request for this post, so it is
  // the part Claude keeps cached between them.
  const shared = briefText(brief);
  // The owner is asked only about a post that promises their own story or
  // test, and only when questions are not switched off. Any other post that
  // leaves blanks, or that the reviewers say needs a real example, goes back
  // to the writer to be written in general terms instead.
  const c = brief.campaign;
  const neverAsk = brief.personalQuestions === "never" || !promisesOwnStory(brief.title, [brief.angle, c?.name, c?.objective, c?.brief, c?.keyPoints]);
  // A new title from the writer (a personal topic written as a general guide).
  let title = brief.title;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const attemptStarted = Date.now();
    const input =
      `${shared}\n\n` +
      (attempt === 1 && brief.revisionNote ? `The owner asked for this to be redone. Their feedback:\n${brief.revisionNote}\n\n` : "") +
      (drafts.length > 0 ? `Previous draft:\n${draftText(drafts[drafts.length - 1])}\n\nFix every one of these review points:\n${feedback}\n\n` : "") +
      'Reply with only a JSON object: {"hook": string, "script": string, "caption": string, "hashtags": string[], "media": string[], "title"?: string}. "media" lists the ids of the library items you used, chosen only from the list provided; use an empty list if none fit. Add "title" only when you give the post a new title.';

    let first = await writeOnce(run, attempt, input, brief, shared);
    if (!first.ok) return { ok: false, stage: "scriptwriter", detail: first.detail, drafts, reviews };
    // The opening decides whether anyone watches: on the first draft, an
    // independent reviewer pits the writer's hook against five others.
    if (options.hookContest !== false && attempt === 1 && ownerPlaceholders(`${first.draft.hook}\n${first.draft.script}`).length === 0) {
      const contest = await run({ agentKey: "critic", task: "hook_contest", maxTokens: 900, effort: "low", excludeFamilies: first.family === "unknown" ? [] : [first.family], input: hookContestPrompt(first.draft, { formulas: brief.playbook?.hooks?.map((h) => `${h.pattern}${h.example ? ` (e.g. ${h.example})` : ""}`), language: brief.language }), cachePrefix: shared }).catch(() => null);
      if (contest?.ok) {
        const applied = applyContest(first.draft, parseContest(contest.text));
        if (applied.changed) first = { ...first, draft: applied.draft };
        reviews.push({ attempt, reviewer: "hook_contest", model: contest.model ?? "", score: null, breakdown: {}, issues: [applied.changed ? `New hook chosen: “${applied.draft.hook}”. ${applied.why}` : `The writer's hook was kept. ${applied.why}`.trim()], blocking: false });
      }
    }
    let chosen = first;
    let lint: LintResult | null = useLint ? lintDraft(first.draft, lintOpts) : null;

    // A draft with blanks left for the owner ("[TOOL NAME]", "[OWNER TO
    // CONFIRM: ...]") cannot pass review until the owner fills them, so no
    // reviewer, second candidate or rewrite is paid for: the owner is asked.
    const blanks = ownerPlaceholders(`${first.draft.hook}\n${first.draft.script}`);
    // With questions switched off, the blanks go back to the writer instead.
    if (blanks.length > 0 && neverAsk && attempt < MAX_ATTEMPTS) {
      drafts.push(first.draft);
      feedback = `- Remove every blank and bracket (${blanks.slice(0, 4).join("; ")}): write those points in general terms, never as the creator's own experience, and retitle the post if its title promises their own story.`;
      continue;
    }
    if (blanks.length > 0) {
      drafts.push(first.draft);
      if (lint) reviews.push({ attempt, reviewer: "linter", model: "rules", score: lint.score, breakdown: {}, issues: lint.issues.map((i) => i.message), blocking: lint.blocking });
      const best = evaluated.length > 0 ? [...evaluated].sort((a, b) => b.score - a.score)[0] : null;
      return {
        ok: true,
        outcome: "needs_owner",
        draft: first.draft,
        drafts,
        score: best?.score ?? null,
        blocking: false,
        attempts: attempt,
        reviews,
        summary: `Waiting for your own details: the draft leaves ${blanks.length} blank${blanks.length === 1 ? "" : "s"} only you can fill (${blanks.slice(0, 4).join("; ")}).`.slice(0, 1500),
      };
    }

    // Pick-best of a few cheap candidates: only when the first draft has lint
    // issues, and never fatal — if another candidate cannot be had, keep the first.
    if (lint && attempt === 1 && candidates > 1 && lint.issues.length > 0) {
      for (let c = 1; c < candidates; c += 1) {
        const alt = await writeOnce(run, attempt, input, brief, shared);
        if (!alt.ok) break;
        const altLint = lintDraft(alt.draft, lintOpts);
        if (altLint.score > lint.score) {
          chosen = alt;
          lint = altLint;
        }
        if (lint.issues.length === 0) break;
      }
    }

    // A title the writer gave in an earlier round stays unless it gives another.
    const written = lint ? lint.fixed : chosen.draft;
    const draft = !written.title && title !== brief.title ? { ...written, title } : written;
    drafts.push(draft);
    const lintPoints = lint ? lintFeedback(lint) : [];
    if (lint) {
      reviews.push({ attempt, reviewer: "linter", model: "rules", score: lint.score, breakdown: {}, issues: lint.issues.map((i) => i.message), blocking: lint.blocking });
    }

    // A mechanically broken draft goes straight back for revision; reviewer
    // calls (and free quota) are not spent on it.
    if (lint && lint.blocking && attempt < MAX_ATTEMPTS) {
      feedback = lintPoints.map((p) => `- ${p}`).join("\n");
      continue;
    }

    // A retitled post is reviewed under its new title, as the general post it now is.
    if (draft.title && draft.title !== title && !seriesOf(brief.title)) title = draft.title;
    const reviewShared = title === brief.title ? shared : briefText({ ...brief, title });
    // A general post is judged as one: the creator's own test or story is
    // deliberately not part of it, whatever the campaign brief says.
    const generalNote = neverAsk ? "\n\nNote for reviewers: this post is written as a general post on purpose. The creator's own test, story or results are not part of it; do not count their absence, or a mismatch with a campaign brief that asks for them, as a problem. Personal details that are in the creator's verified personal knowledge are real and allowed." : "";
    const material = `${reviewShared}${generalNote}\n\nContent to review:\n${draftText(draft)}`;
    // Reviewers run on a different model family from the writer.
    const independent = { excludeFamilies: chosen.family === "unknown" ? [] : [chosen.family], maxTokens: 1200, cachePrefix: reviewShared };

    // The three reviewers do not depend on one another, so they are asked at
    // the same time: a review takes as long as the slowest of them, not the
    // sum. With a slow model this is the difference between a post that is
    // finished and one that runs out of time.
    const [criticAsk, factAsk, brandAsk] = await Promise.all([
      askReviewer<CriticReview>(
        run,
        {
          agentKey: "critic",
          task: "critique",
          ...independent,
          input: `${material}\n\nScore each dimension honestly. Reply with only a JSON object: {"scores": {${rubricText}}, "issues": string[], "critical": {"factual_error": boolean, "fabricated_experience": boolean, "copyright_risk": boolean, "policy_violation": boolean}}.`,
        },
        "critic",
        parseCriticReview,
      ),
      askReviewer(
        run,
        {
          agentKey: "fact_checker",
          task: "fact_check",
          ...independent,
          // A checklist against the sources: thorough thinking adds cost, not catches.
          effort: "low",
          input: `${material}\n\nList every important factual claim and give each one status:\n- "supported": the sources above back it.\n- "common_knowledge": a well-established, widely documented general fact or plain explanation that an expert would accept without a citation (for example how a technology works in general terms, or what a term means), with no specific number, price, date, statistic, rule, ranking, quote or claim about a named product's current features.\n- "supported" also covers a personal experience or detail of the creator that their verified personal knowledge (in your context) states.\n- "unsupported": it needs a source and the sources above do not back it, including any specific number, price, date, statistic, rule or recent event, and any personal experience of the creator that is not in their verified personal knowledge.\n- "outdated": the sources show it is no longer true.\nBe strict with specifics and fair with explanations. Reply with only a JSON object: {"claims": [{"claim": string, "status": "supported" | "common_knowledge" | "unsupported" | "outdated", "source": string}]}.`,
        },
        "fact checker",
        parseFactCheck,
      ),
      askReviewer(
        run,
        {
          agentKey: "brand_editor",
          task: "brand_check",
          maxTokens: 800,
          effort: "low",
          cachePrefix: reviewShared,
          input: `${material}\n\nCheck the content against the Brand Constitution and voice rules. Set "blocking": true only for a problem that must stop publication: a forbidden claim, topic or word, an unsafe or offensive line, private personal data, or invented personal experience. Length, wording, rhythm and call-to-action details are never blocking; list them so the next draft can fix them. Reply with only a JSON object: {"deviations": [{"issue": string, "blocking": boolean}]}. Use an empty list if the content fits the brand.`,
        },
        "brand editor",
        parseBrandCheck,
      ),
    ]);
    if (!criticAsk.ok) return { ok: false, stage: "critic", detail: criticAsk.detail, drafts, reviews };
    const critic = criticAsk.value;
    reviews.push({ attempt, reviewer: "critic", model: criticAsk.model, score: critic.score, breakdown: critic.breakdown, issues: [...critic.issues, ...critic.critical.map((c) => `Critical: ${c.replace(/_/g, " ")}`)], blocking: critic.critical.length > 0 });

    if (!factAsk.ok) return { ok: false, stage: "fact_checker", detail: factAsk.detail, drafts, reviews };
    const facts = factAsk.value;
    reviews.push({ attempt, reviewer: "fact_checker", model: factAsk.model, score: null, breakdown: {}, issues: facts.unsupported, blocking: facts.blocking });

    if (!brandAsk.ok) return { ok: false, stage: "brand_editor", detail: brandAsk.detail, drafts, reviews };
    const brand = brandAsk.value;
    reviews.push({ attempt, reviewer: "brand_editor", model: brandAsk.model, score: null, breakdown: {}, issues: brand.deviations, blocking: brand.blocking });

    const blocking = critic.critical.length > 0 || facts.blocking || brand.blocking || Boolean(lint?.blocking);
    const points = [
      ...critic.issues,
      ...critic.critical.map((c) => `Critical problem: ${c.replace(/_/g, " ")}`),
      ...facts.unsupported.map((c) => `Unsupported claim: ${c}`),
      ...brand.deviations.map((d) => `Brand deviation: ${d}`),
      ...lintPoints,
    ];
    const current: Evaluated = { draft, score: critic.score, blocking, attempt, points };
    evaluated.push(current);

    const outcome = decide(critic.score, blocking, attempt);
    if (outcome === "eligible") {
      return { ok: true, outcome, draft, drafts, score: critic.score, blocking, attempts: attempt, reviews, summary: summaryFor(current, attempt) };
    }
    // The reviewers want the owner's own test, story or details: a rewrite
    // without them fails again, so stop and ask the owner now.
    const wantsOwner = ownerInputNeeded(title, points, critic.critical);
    if (wantsOwner && neverAsk) points.push("The creator's own test or story is not available and will not be: make it an honest, useful general post instead (how to do it, what people usually find, what to check), never claiming it happened to the creator, with a title that fits.");
    else if (wantsOwner) {
      return { ok: true, outcome: "needs_owner", draft, drafts, score: critic.score, blocking, attempts: attempt, reviews, summary: `Waiting for your own details. ${summaryFor(current, attempt)}`.slice(0, 1500) };
    }
    // Another round takes about as long as this one did. If that would run
    // past the time allowed, stop here with what has been reviewed.
    const outOfTime = options.deadline !== undefined && Date.now() + (Date.now() - attemptStarted) * 1.1 > options.deadline;
    if (attempt === MAX_ATTEMPTS || outOfTime) {
      // Out of attempts or time: return the best reviewed draft — unblocked
      // first, then the highest score, then the most recent.
      const best = [...evaluated].sort((a, b) => Number(a.blocking) - Number(b.blocking) || b.score - a.score || b.attempt - a.attempt)[0];
      return {
        ok: true,
        outcome: decide(best.score, best.blocking, MAX_ATTEMPTS),
        draft: best.draft,
        drafts,
        score: best.score,
        blocking: best.blocking,
        attempts: attempt,
        reviews,
        summary: summaryFor(best, attempt),
      };
    }
    feedback = points.map((p) => `- ${p}`).join("\n") || "- Raise the overall quality: stronger hook, more specific value, more natural voice.";
  }
  throw new Error("unreachable");
}
