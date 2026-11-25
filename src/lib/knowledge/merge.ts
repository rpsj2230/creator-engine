import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mergedTags, mergePrompt, parseMergeReply, type MergeFact, type MergeGroup } from "./merge-core";
import { afterWordsChanged, TAGGED_MARK, topicsInTags } from "./topics";
import { clearFingerprint } from "./facts";

export const MERGED_ACTION = "knowledge.merged";

// Finds facts that say the same thing and, with `apply`, merges each group
// into its newest fact (keeping every distinct detail) and removes the rest.
// Facts are compared within a topic, so each request stays small. Uses the
// writer agent, so the facts only go to providers the owner allows.
export async function mergeDuplicateFacts(admin: SupabaseClient, brandId: string, ownerId: string, opts: { apply: boolean; deadline: number }): Promise<{ groups: { titles: string[]; into: string }[]; removed: number }> {
  const { data } = await admin.from("personal_knowledge").select("id, title, body, tags, created_at").eq("brand_id", brandId).eq("verified", true).order("created_at", { ascending: true }).limit(3000);
  const facts = (data ?? []) as MergeFact[];
  // Facts grouped by their first topic (untagged ones together).
  const byTopic = new Map<string, MergeFact[]>();
  for (const f of facts) {
    const topic = topicsInTags(f.tags)[0] ?? "untagged";
    byTopic.set(topic, [...(byTopic.get(topic) ?? []), f]);
  }
  const { runAgent } = await import("@/lib/ai/gateway");
  const found: MergeGroup[] = [];
  const taken = new Set<string>();
  for (const [, list] of byTopic) {
    for (let i = 0; i < list.length && Date.now() + 50_000 < opts.deadline; i += 80) {
      const batch = list.slice(i, i + 80).filter((f) => !taken.has(f.id));
      if (batch.length < 2) continue;
      const reply = await runAgent({ brandId, ownerId, agentKey: "scriptwriter", task: "merge_knowledge", input: mergePrompt(batch), maxTokens: 6000, budgetMs: 90_000, effort: "low" });
      if (!reply.ok) continue;
      for (const g of parseMergeReply(reply.text, batch)) {
        if ([g.keep, ...g.remove].some((id) => taken.has(id))) continue;
        [g.keep, ...g.remove].forEach((id) => taken.add(id));
        found.push(g);
      }
    }
  }
  const titleOf = new Map(facts.map((f) => [f.id, f.title]));
  const tagsOf = new Map(facts.map((f) => [f.id, f.tags]));
  if (opts.apply) {
    for (const g of found) {
      const tags = afterWordsChanged(mergedTags([g.keep, ...g.remove].map((id) => tagsOf.get(id) ?? null), TAGGED_MARK));
      const { error } = await admin.from("personal_knowledge").update({ title: g.title, body: g.body, tags, verified: true }).eq("id", g.keep);
      if (error) continue;
      await admin.from("personal_knowledge").delete().in("id", g.remove);
      await clearFingerprint(admin, [g.keep]);
    }
    if (found.length > 0) {
      await admin.from("audit_logs").insert({
        brand_id: brandId,
        actor_type: "system",
        action: MERGED_ACTION,
        entity_type: "brand",
        entity_id: brandId,
        details: { merged: found.map((g) => ({ into: g.title, from: [g.keep, ...g.remove].map((id) => titleOf.get(id)) })), at: new Date().toISOString() },
      });
    }
  }
  return { groups: found.map((g) => ({ titles: [g.keep, ...g.remove].map((id) => titleOf.get(id) ?? id), into: g.title })), removed: opts.apply ? found.reduce((n, g) => n + g.remove.length, 0) : 0 };
}

// Merging again once enough new facts have arrived since the last time.
export async function mergeIfGrown(admin: SupabaseClient, brandId: string, ownerId: string, deadline: number, threshold = 20): Promise<boolean> {
  const { data: last } = await admin.from("audit_logs").select("created_at").eq("brand_id", brandId).in("action", [MERGED_ACTION, "knowledge.merge_checked"]).order("id", { ascending: false }).limit(1);
  const since = (last?.[0] as { created_at?: string } | undefined)?.created_at ?? "1970-01-01T00:00:00Z";
  const { count } = await admin.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("verified", true).gt("created_at", since);
  if ((count ?? 0) < threshold) return false;
  await mergeDuplicateFacts(admin, brandId, ownerId, { apply: true, deadline });
  await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: "knowledge.merge_checked", entity_type: "brand", entity_id: brandId, details: { at: new Date().toISOString() } });
  return true;
}
