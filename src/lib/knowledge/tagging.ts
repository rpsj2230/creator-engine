import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CORE_TAG, parseTagReply, retag, TAGGED_MARK, tagPrompt } from "./topics";

type Fact = { id: string; brand_id: string; title: string; body: string; tags: string[] | null };

// Tags verified facts that have not been tagged yet (new, or edited since),
// a batch at a time, until `deadline`. Uses the writer agent, which is
// allowed to see Personal knowledge, so the facts only go to providers the
// owner allows. When no model answers, the facts get topics from their words
// and are tried again later.
export async function tagUntaggedFacts(admin: SupabaseClient, opts: { limit: number; deadline: number; batch?: number }): Promise<{ tagged: number; remaining: number }> {
  const { data } = await admin.from("personal_knowledge").select("id, brand_id, title, body, tags").eq("verified", true).not("tags", "cs", `{${TAGGED_MARK}}`).order("created_at", { ascending: true }).limit(opts.limit);
  const facts = (data ?? []) as Fact[];
  if (facts.length === 0) return { tagged: 0, remaining: 0 };
  const brandIds = [...new Set(facts.map((f) => f.brand_id))];
  const { data: brands } = await admin.from("brands").select("id, created_by").in("id", brandIds);
  const ownerOf = new Map(((brands ?? []) as { id: string; created_by: string }[]).map((b) => [b.id, b.created_by]));
  const { runAgent } = await import("@/lib/ai/gateway");
  const size = Math.max(5, opts.batch ?? 40);
  let tagged = 0;
  for (const brandId of brandIds) {
    const mine = facts.filter((f) => f.brand_id === brandId);
    for (let i = 0; i < mine.length && Date.now() + 45_000 < opts.deadline; i += size) {
      const batch = mine.slice(i, i + size);
      const ownerId = ownerOf.get(brandId);
      const reply = ownerId ? await runAgent({ brandId, ownerId, agentKey: "scriptwriter", task: "tag_knowledge", input: tagPrompt(batch), maxTokens: 3000, budgetMs: 60_000, effort: "low" }) : null;
      const results = reply?.ok ? parseTagReply(reply.text, batch.length) : null;
      for (const [j, fact] of batch.entries()) {
        const tags = retag(fact.tags, fact, results ? results[j] : null, (fact.tags ?? []).includes(CORE_TAG));
        await admin.from("personal_knowledge").update({ tags }).eq("id", fact.id);
        if (results) tagged += 1;
      }
    }
  }
  return { tagged, remaining: facts.length - tagged };
}
