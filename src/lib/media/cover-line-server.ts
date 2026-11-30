import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { courseCover } from "@/lib/content/series";
import { coverLine } from "./cover";
import { acceptCoverLine, COVER_LINE_ACTION, coverLineKey, coverLinePrompt, parseCoverRecord, savedCoverLine, type CoverRecord } from "./cover-line";

type Post = { id: string; brand_id: string; title: string | null; hook: string | null; script?: string | null; language?: string | null };

// The latest cover record for a post (the owner's line, or the AI's).
export async function readCoverRecord(db: SupabaseClient, brandId: string, postId: string): Promise<CoverRecord | null> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", COVER_LINE_ACTION).eq("entity_id", postId).order("id", { ascending: false }).limit(1);
  const row = (data ?? [])[0] as { details?: unknown } | undefined;
  return row ? parseCoverRecord(row.details) : null;
}

// The cover words for a post's video: the owner's own line when they typed
// one; else the AI's line for this title and hook (written once, kept
// against the post); else the title shortened by rule. Never throws: cover
// words that cannot be written never stop a video.
export async function ensureCoverLine(admin: SupabaseClient, post: Post): Promise<string> {
  const title = post.title ?? "";
  const fallback = coverLine(title, post.hook);
  try {
    const key = coverLineKey(title, post.hook);
    const record = await readCoverRecord(admin, post.brand_id, post.id);
    if (record?.by === "owner") return record.line;
    // A course episode's thumbnail words are planned with the course.
    const planned = courseCover(title);
    if (planned) return planned;
    const saved = savedCoverLine(record, key);
    if (saved) return saved;

    const { data: brand } = await admin.from("brands").select("created_by").eq("id", post.brand_id).maybeSingle();
    const ownerId = (brand as { created_by?: string } | null)?.created_by;
    if (!ownerId) return fallback;
    const { runAgent } = await import("@/lib/ai/gateway");
    const reply = await runAgent({
      brandId: post.brand_id,
      ownerId,
      agentKey: "scriptwriter",
      task: "cover_line",
      input: coverLinePrompt({ title, hook: post.hook, script: post.script, language: post.language }),
      maxTokens: 400,
      budgetMs: 20_000,
      effort: "low",
    }).catch(() => null);
    const line = reply?.ok ? acceptCoverLine(reply.text, title) : null;
    // Not accepted: the title shortened by rule, and the AI asked again next time.
    if (!line) return fallback;
    // The owner may have typed their own meanwhile: theirs wins.
    const latest = await readCoverRecord(admin, post.brand_id, post.id);
    if (latest?.by === "owner") return latest.line;
    await admin.from("audit_logs").insert({ brand_id: post.brand_id, actor_type: "agent", action: COVER_LINE_ACTION, entity_type: "content_item", entity_id: post.id, details: { line, key, by: "ai" } });
    return line;
  } catch (error) {
    console.error(`cover line for ${post.id}: ${error instanceof Error ? error.message : "failed"}`);
    return fallback;
  }
}
