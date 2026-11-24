import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { OWNER_QUESTIONS_ACTION, needsOwnerDetails, parseAiQuestions, parseOwnerQuestions, questionsFromDraft, questionsFromTopic, type OwnerQuestions } from "./owner-questions-core";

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

  const fromDraft = questionsFromDraft(text);
  let questions: OwnerQuestions = { questions: fromDraft.questions, note: fromDraft.note, answered: false, source: "draft" };
  if (questions.questions.length === 0 && run) {
    const reply = await run(
      [
        `A short social media post titled “${post.title}” could not be finished because it needs the creator's own real experience, which is not on record.`,
        issues.length ? `The reviewers said:\n${issues.slice(0, 6).map((i) => `- ${i}`).join("\n")}` : "",
        "Write 3 to 5 short, friendly questions to ask the creator, each answerable in one or two sentences, about their own experience of this topic. Do not ask for an address, an area, an employer's name, ID numbers or an exact salary. Do not ask anything their verified personal knowledge already answers.",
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
