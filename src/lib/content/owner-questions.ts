import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { OWNER_QUESTIONS_ACTION, needsOwnerDetails, needsSuggestions, parseAiQuestions, parseOwnerQuestions, parseSuggestionReply, questionsFromDraft, questionsFromTopic, suggestionPrompt, withKnownAnswers, answersNote, matchSavedAnswer, OWNER_ANSWER_TAG, COMMON_QUESTIONS_ACTION, commonQuestionsPrompt, liveGroups, parseCommonGroups, parseCommonQuestions, questionSetKey, type CommonGroup, type OpenQuestion, type OwnerQuestions } from "./owner-questions-core";

type Post = { id: string; brand_id: string; title: string; hook: string | null; script: string | null };

// The latest questions recorded for a post, or null.
export async function readOwnerQuestions(db: SupabaseClient, brandId: string, contentId: string): Promise<OwnerQuestions | null> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", OWNER_QUESTIONS_ACTION).eq("entity_id", contentId).order("id", { ascending: false }).limit(1);
  return parseOwnerQuestions((data?.[0] as { details?: unknown } | undefined)?.details);
}

// The posts among `ids` that are waiting for the owner's answers.
export async function postsAwaitingAnswers(db: SupabaseClient, brandId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data } = await db.from("audit_logs").select("entity_id, details").eq("brand_id", brandId).eq("action", OWNER_QUESTIONS_ACTION).in("entity_id", ids).order("id", { ascending: false }).limit(500);
  const latest = new Map<string, OwnerQuestions | null>();
  for (const row of (data ?? []) as { entity_id: string; details: unknown }[]) if (!latest.has(row.entity_id)) latest.set(row.entity_id, parseOwnerQuestions(row.details));
  return new Set([...latest.entries()].filter(([, q]) => q && !q.answered).map(([id]) => id));
}

export async function saveOwnerQuestions(db: SupabaseClient, post: { id: string; brand_id: string }, questions: OwnerQuestions, actor: { type: "system" | "user"; id: string | null }): Promise<void> {
  await db.from("audit_logs").insert({ brand_id: post.brand_id, actor_id: actor.id, actor_type: actor.type, action: OWNER_QUESTIONS_ACTION, entity_type: "content_item", entity_id: post.id, details: questions });
}

// Works out what to ask the owner for a post that failed for want of their
// own details, records it and tells the owner. Questions come from the
// draft's own blanks; when it has none, a writer model phrases them from the
// reviewers' points; when no model answers, plain questions about the topic
// are used. Returns null when the post did not fail for that reason, or
// already waits for answers.
export async function askOwnerForDetails(
  admin: SupabaseClient,
  post: Post,
  issues: string[],
  run?: (input: string) => Promise<string | null>,
  opts: { redo?: boolean } = {},
): Promise<OwnerQuestions | null> {
  const text = `${post.hook ?? ""}\n${post.script ?? ""}`;
  if (!needsOwnerDetails(text, issues, post.title)) return null;
  const existing = await readOwnerQuestions(admin, post.brand_id, post.id);
  if (existing && !existing.answered && !opts.redo) return existing;
  // A post asks the owner at most once: once its questions were answered or
  // skipped, anything still missing is written in general terms instead.
  if (existing?.answered && !opts.redo) return null;

  const fromDraft = questionsFromDraft(text);
  let questions: OwnerQuestions = { questions: fromDraft.questions, note: fromDraft.note, answered: false, source: "draft" };
  if (questions.questions.length === 0 && run) {
    const reply = await run(
      [
        `A short social media post titled “${post.title}” could not be finished because it needs the creator's own real experience, which is not on record.`,
        issues.length ? `The reviewers said:\n${issues.slice(0, 6).map((i) => `- ${i}`).join("\n")}` : "",
        "Write 2 to 4 short, friendly questions to ask the creator, each answerable in one or two sentences, about their own experience of this topic. Do not ask for an address, an area, an employer's name, ID numbers or an exact salary. Do not ask anything their verified personal knowledge already answers. Never ask them to check a website, a source or a rule, or when they checked one: sources are found by the app.",
        'Reply with only a JSON object: {"questions": [string]}',
      ]
        .filter(Boolean)
        .join("\n\n"),
    ).catch(() => null);
    const asked = reply ? parseAiQuestions(reply) : [];
    if (asked.length > 0) questions = { questions: asked, note: "", answered: false, source: "ai" };
  }
  if (questions.questions.length === 0) questions = { questions: questionsFromTopic(post.title), note: "", answered: false, source: "topic" };

  await saveOwnerQuestions(admin, post, questions, { type: "system", id: null });
  // Asked again with better questions: the owner was told already.
  if (existing && !existing.answered) return questions;
  await admin.from("notifications").insert({
    brand_id: post.brand_id,
    type: "approval",
    title: `Your details are needed: ${post.title}`.slice(0, 200),
    body: `This post needs your own experience, which the AI does not know and never invents. Answer ${questions.questions.length} short question${questions.questions.length === 1 ? "" : "s"} on the post's page; your answers are saved to your Personal knowledge for future posts too, and the post is rewritten with them.`,
    link: `/content/${post.id}`,
  });
  return questions;
}

// Drafts suggested answers for a post's open questions and records them with
// the questions. Returns the questions with their suggestions, or null when
// no model answered usefully. Nothing reaches Personal knowledge until the
// owner confirms.
export async function suggestAnswers(db: SupabaseClient, post: Post, asked: OwnerQuestions, run: (input: string) => Promise<string | null>): Promise<OwnerQuestions | null> {
  const reply = await run(suggestionPrompt(post, asked)).catch(() => null);
  // Even when no model answers, the check below still runs and is recorded,
  // so the questions are never held back for good.
  const parsed = (reply ? parseSuggestionReply(reply, asked.questions.length) : null) ?? { answers: asked.questions.map(() => ""), known: [] as number[] };
  // Backstop for the AI's own check: a question that clearly asks what one of
  // the owner's saved answers already says is treated as answered by it.
  const { data: saved } = await db.from("personal_knowledge").select("title, body").eq("brand_id", post.brand_id).eq("verified", true).contains("tags", [OWNER_ANSWER_TAG]).limit(500);
  for (const [i, question] of asked.questions.entries()) {
    if (parsed.known.includes(i)) continue;
    const match = matchSavedAnswer(question, (saved ?? []) as { title: string; body: string }[]);
    if (match) {
      parsed.known.push(i);
      parsed.answers[i] = match.body;
    }
  }
  // Suggestions already there are kept; only the empty ones are filled.
  const suggestions = parsed.answers.map((answer, i) => asked.suggestions?.[i] || answer);
  const changed = !asked.suggestions || suggestions.some((a, i) => a !== asked.suggestions?.[i]) || parsed.known.length > 0;
  // Questions Personal knowledge already answers leave the owner's list. The
  // attempt is recorded even when nothing new came of it, so the same post is
  // not checked again until Personal knowledge grows.
  const next = withKnownAnswers({ ...asked, suggestions, suggestedAt: new Date().toISOString() }, parsed.answers, parsed.known);
  await saveOwnerQuestions(db, post, next, { type: "system", id: null });
  // Every question was already answered: the post is rewritten with those
  // facts and leaves Needs me without the owner doing anything.
  if (next.answered && !asked.answered) {
    await db.from("content_items").update({ revision_note: answersNote(next.known ?? [], []), render_status: "none" }).eq("id", post.id).eq("brand_id", post.brand_id);
    const { enqueue } = await import("./queue");
    await enqueue(db, post.brand_id, [post.id]);
  }
  return changed ? next : null;
}

// Suggested answers for posts whose open questions have none yet, or have
// empty ones that newer Personal knowledge may now fill, a few at a time,
// until `deadline`. Used by the background
// worker after its writing, so new questions arrive with suggestions.
// With `blanks`, posts that have some suggestions but not all are filled in too.
// With `all`, every waiting post is checked again (after a change to how the
// check works).
export async function fillMissingSuggestions(admin: SupabaseClient, opts: { limit: number; deadline: number; atOnce?: number; blanks?: boolean; all?: boolean; skip?: Set<string> }): Promise<{ filled: number; remaining: number }> {
  const { data } = await admin.from("audit_logs").select("entity_id, brand_id, details").eq("action", OWNER_QUESTIONS_ACTION).order("id", { ascending: false }).limit(2000);
  const latest = new Map<string, { brandId: string; asked: OwnerQuestions | null }>();
  for (const row of (data ?? []) as { entity_id: string; brand_id: string; details: unknown }[]) {
    if (!latest.has(row.entity_id)) latest.set(row.entity_id, { brandId: row.brand_id, asked: parseOwnerQuestions(row.details) });
  }
  // When each brand's verified Personal knowledge last grew.
  const brandIdsAsked = [...new Set([...latest.values()].map((v) => v.brandId))];
  const knowledgeAt = new Map<string, string | null>();
  await Promise.all(
    brandIdsAsked.map(async (brandId) => {
      const { data: k } = await admin.from("personal_knowledge").select("created_at").eq("brand_id", brandId).eq("verified", true).order("created_at", { ascending: false }).limit(1);
      knowledgeAt.set(brandId, ((k ?? [])[0] as { created_at?: string } | undefined)?.created_at ?? null);
    }),
  );
  const waiting = [...latest.entries()].filter(([id, v]) => v.asked && !opts.skip?.has(id) && (opts.all ? !v.asked.answered : needsSuggestions(v.asked, knowledgeAt.get(v.brandId) ?? null, opts.blanks)));
  if (waiting.length === 0) return { filled: 0, remaining: 0 };
  const { data: rows } = await admin.from("content_items").select("id, brand_id, title, hook, script, status").in("id", waiting.map(([id]) => id)).not("status", "in", "(approved,published)");
  const posts = (rows ?? []) as (Post & { status: string })[];
  const brandIds = [...new Set(posts.map((p) => p.brand_id))];
  const { data: brands } = brandIds.length ? await admin.from("brands").select("id, created_by").in("id", brandIds) : { data: [] };
  const ownerOf = new Map(((brands ?? []) as { id: string; created_by: string }[]).map((b) => [b.id, b.created_by]));
  const { runAgent } = await import("@/lib/ai/gateway");

  let filled = 0;
  let next = 0;
  const todo = posts.slice(0, opts.limit);
  const lane = async () => {
    while (next < todo.length && Date.now() + 60_000 < opts.deadline) {
      const post = todo[next++];
      const asked = latest.get(post.id)?.asked;
      const ownerId = ownerOf.get(post.brand_id);
      if (!asked || !ownerId) continue;
      const done = await suggestAnswers(admin, post, asked, async (input) => {
        // The writer agent, because it is given the owner's verified personal knowledge.
        const reply = await runAgent({ brandId: post.brand_id, ownerId, agentKey: "scriptwriter", task: "suggest_answers", input, maxTokens: 1500, budgetMs: 55_000, effort: "low", knowledgeFocus: `${post.title}\n${asked.questions.join("\n")}` });
        return reply.ok ? reply.text : null;
      });
      if (done) filled += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.atOnce ?? 3) }, lane));
  return { filled, remaining: posts.length - filled };
}

// Drafts suggestions for one post's questions straight away (used when the
// post has just been written and its questions made).
export async function suggestNow(admin: SupabaseClient, post: Post, ownerId: string, asked: OwnerQuestions): Promise<void> {
  const { runAgent } = await import("@/lib/ai/gateway");
  await suggestAnswers(admin, post, asked, async (input) => {
    const reply = await runAgent({ brandId: post.brand_id, ownerId, agentKey: "scriptwriter", task: "suggest_answers", input, maxTokens: 1500, budgetMs: 35_000, effort: "low", knowledgeFocus: `${post.title}\n${asked.questions.join("\n")}` });
    return reply.ok ? reply.text : null;
  });
}

// Every question still waiting for the owner on this brand's posts.
export async function openQuestions(db: SupabaseClient, brandId: string): Promise<{ list: OpenQuestion[]; byPost: Map<string, OwnerQuestions> }> {
  const { data } = await db.from("audit_logs").select("entity_id, details").eq("brand_id", brandId).eq("action", OWNER_QUESTIONS_ACTION).order("id", { ascending: false }).limit(3000);
  const latest = new Map<string, OwnerQuestions | null>();
  for (const row of (data ?? []) as { entity_id: string; details: unknown }[]) if (!latest.has(row.entity_id)) latest.set(row.entity_id, parseOwnerQuestions(row.details));
  const openIds = [...latest.entries()].filter(([, q]) => q && !q.answered).map(([id]) => id);
  if (openIds.length === 0) return { list: [], byPost: new Map() };
  const { data: posts } = await db.from("content_items").select("id, title").eq("brand_id", brandId).in("id", openIds).not("status", "in", "(approved,published,in_review)");
  const byPost = new Map<string, OwnerQuestions>();
  const list: OpenQuestion[] = [];
  for (const post of (posts ?? []) as { id: string; title: string }[]) {
    const asked = latest.get(post.id)!;
    byPost.set(post.id, asked);
    asked.questions.forEach((question, i) => list.push({ postId: post.id, postTitle: post.title, question, suggestion: asked.suggestions?.[i] ?? "" }));
  }
  return { list, byPost };
}

// The "Answer once" groups for Needs me: as last worked out, limited to the
// questions still waiting.
export async function readCommonQuestions(db: SupabaseClient, brandId: string, open?: OpenQuestion[]): Promise<CommonGroup[]> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COMMON_QUESTIONS_ACTION).order("id", { ascending: false }).limit(1);
  const stored = parseCommonQuestions((data?.[0] as { details?: unknown } | undefined)?.details ?? null);
  if (!stored) return [];
  return liveGroups(stored.groups, open ?? (await openQuestions(db, brandId)).list);
}

// Works out the groups again when the set of waiting questions has changed
// (one AI call), and stores them.
export async function refreshCommonQuestions(admin: SupabaseClient, brandId: string, ownerId: string, force = false): Promise<{ groups: number; posts: number; refreshed: boolean }> {
  const { list } = await openQuestions(admin, brandId);
  const posts = new Set(list.map((q) => q.postId)).size;
  if (posts < 2) return { groups: 0, posts, refreshed: false };
  const key = questionSetKey(list);
  const { data } = await admin.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COMMON_QUESTIONS_ACTION).order("id", { ascending: false }).limit(1);
  const stored = parseCommonQuestions((data?.[0] as { details?: unknown } | undefined)?.details ?? null);
  if (stored?.key === key && !force) return { groups: liveGroups(stored.groups, list).length, posts, refreshed: false };
  const { runAgent } = await import("@/lib/ai/gateway");
  const reply = await runAgent({ brandId, ownerId, agentKey: "scriptwriter", task: "group_questions", input: commonQuestionsPrompt(list.slice(0, 200)), maxTokens: 3000, budgetMs: 90_000, effort: "low" });
  if (!reply.ok) return { groups: stored ? liveGroups(stored.groups, list).length : 0, posts, refreshed: false };
  const groups = parseCommonGroups(reply.text, list.slice(0, 200));
  await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: COMMON_QUESTIONS_ACTION, entity_type: "brand", entity_id: brandId, details: { key, groups, at: new Date().toISOString() } });
  return { groups: groups.length, posts, refreshed: true };
}

// Fills one answer into every post that asked for it: those questions leave
// the posts' lists, and a post with nothing left is rewritten with what it now
// knows. Returns the posts that need nothing more from the owner.
export async function applyAnswerToPosts(db: SupabaseClient, brandId: string, items: { postId: string; question: string }[], answer: string, byPost: Map<string, OwnerQuestions>, actorId: string | null): Promise<string[]> {
  const finished: string[] = [];
  const perPost = new Map<string, string[]>();
  for (const it of items) perPost.set(it.postId, [...(perPost.get(it.postId) ?? []), it.question]);
  for (const [postId, questions] of perPost) {
    const asked = byPost.get(postId);
    if (!asked || asked.answered) continue;
    const idx = asked.questions.map((q, i) => (questions.includes(q) ? i : -1)).filter((i) => i >= 0);
    if (idx.length === 0) continue;
    const next = withKnownAnswers(asked, asked.questions.map((_, i) => (idx.includes(i) ? answer : "")), idx);
    byPost.set(postId, next);
    await saveOwnerQuestions(db, { id: postId, brand_id: brandId }, next, { type: actorId ? "user" : "system", id: actorId });
    if (next.answered) {
      await db.from("content_items").update({ revision_note: answersNote(next.known ?? [], []), render_status: "none" }).eq("id", postId).eq("brand_id", brandId);
      finished.push(postId);
    }
  }
  return finished;
}
