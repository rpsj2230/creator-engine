import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mergedTags, mergePrompt, parseMergeReply, type MergeFact, type MergeGroup } from "./merge-core";
import { afterWordsChanged, TAGGED_MARK, topicsInTags } from "./topics";
import { clearFingerprint } from "./facts";

// "Possible duplicates", as in a contacts app: the AI proposes groups of facts
// that say the same thing, with a merged version, and nothing changes until
// the owner presses Merge (after editing the merged words if they like) or
// says Not duplicates (remembered, so the group is not proposed again).

export const MERGED_ACTION = "knowledge.merged";
export const SUGGESTIONS_ACTION = "knowledge.merge_suggestions";
export const NOT_DUPLICATES_ACTION = "knowledge.not_duplicates";

export type Suggestion = MergeGroup & { at: string };
export type SuggestionView = Suggestion & { facts: { id: string; title: string; body: string }[] };

const key = (ids: string[]) => [...ids].sort().join(",");

async function dismissedSets(db: SupabaseClient, brandId: string): Promise<string[][]> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", NOT_DUPLICATES_ACTION).order("id", { ascending: false }).limit(500);
  return ((data ?? []) as { details: { ids?: string[] } | null }[]).map((r) => r.details?.ids ?? []).filter((ids) => ids.length > 1);
}

// A group the owner said are not duplicates (or a part of one) is not
// proposed again.
const dismissedCovers = (dismissed: string[][], ids: string[]) => dismissed.some((set) => ids.every((id) => set.includes(id)));

// Works out the groups (one AI pass per topic, so each request stays small).
// Uses the writer agent, so the facts only go to providers the owner allows.
async function findGroups(admin: SupabaseClient, brandId: string, ownerId: string, deadline: number): Promise<MergeGroup[]> {
  const { data } = await admin.from("personal_knowledge").select("id, title, body, tags, created_at").eq("brand_id", brandId).eq("verified", true).order("created_at", { ascending: true }).limit(3000);
  const facts = (data ?? []) as MergeFact[];
  const byTopic = new Map<string, MergeFact[]>();
  for (const f of facts) {
    const topic = topicsInTags(f.tags)[0] ?? "untagged";
    byTopic.set(topic, [...(byTopic.get(topic) ?? []), f]);
  }
  const { runAgent } = await import("@/lib/ai/gateway");
  const found: MergeGroup[] = [];
  const taken = new Set<string>();
  for (const [, list] of byTopic) {
    for (let i = 0; i < list.length && Date.now() + 50_000 < deadline; i += 80) {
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
  return found;
}

// Proposes duplicate groups now and stores them for the owner to review.
export async function suggestDuplicates(admin: SupabaseClient, brandId: string, ownerId: string, deadline: number): Promise<number> {
  const dismissed = await dismissedSets(admin, brandId);
  const at = new Date().toISOString();
  const groups = (await findGroups(admin, brandId, ownerId, deadline)).filter((g) => !dismissedCovers(dismissed, [g.keep, ...g.remove])).map((g) => ({ ...g, at }));
  await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: SUGGESTIONS_ACTION, entity_type: "brand", entity_id: brandId, details: { at, groups } });
  return groups.length;
}

// Proposes again once 20 facts have arrived since the last proposal.
export async function suggestIfGrown(admin: SupabaseClient, brandId: string, ownerId: string, deadline: number, threshold = 20): Promise<boolean> {
  const { data: last } = await admin.from("audit_logs").select("created_at").eq("brand_id", brandId).eq("action", SUGGESTIONS_ACTION).order("id", { ascending: false }).limit(1);
  const since = (last?.[0] as { created_at?: string } | undefined)?.created_at;
  const query = admin.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("verified", true);
  const { count } = since ? await query.gt("created_at", since) : await query;
  if ((count ?? 0) < threshold) return false;
  await suggestDuplicates(admin, brandId, ownerId, deadline);
  return true;
}

async function storedSuggestions(db: SupabaseClient, brandId: string): Promise<Suggestion[]> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", SUGGESTIONS_ACTION).order("id", { ascending: false }).limit(1);
  const groups = (data?.[0] as { details?: { groups?: Suggestion[] } } | undefined)?.details?.groups;
  return Array.isArray(groups) ? groups.filter((g) => typeof g?.keep === "string" && Array.isArray(g.remove)) : [];
}

// The proposals still valid (every fact still there), with each fact's words.
export async function readSuggestions(db: SupabaseClient, brandId: string): Promise<SuggestionView[]> {
  const groups = await storedSuggestions(db, brandId);
  if (groups.length === 0) return [];
  const ids = [...new Set(groups.flatMap((g) => [g.keep, ...g.remove]))];
  const { data } = await db.from("personal_knowledge").select("id, title, body").eq("brand_id", brandId).in("id", ids);
  const byId = new Map(((data ?? []) as { id: string; title: string; body: string }[]).map((f) => [f.id, f]));
  return groups
    .filter((g) => [g.keep, ...g.remove].every((id) => byId.has(id)))
    .map((g) => ({ ...g, facts: [g.keep, ...g.remove].map((id) => byId.get(id)!) }));
}

async function dropSuggestion(db: SupabaseClient, brandId: string, ids: string[]) {
  const remaining = (await storedSuggestions(db, brandId)).filter((g) => key([g.keep, ...g.remove]) !== key(ids));
  await db.from("audit_logs").insert({ brand_id: brandId, actor_type: "user", action: SUGGESTIONS_ACTION, entity_type: "brand", entity_id: brandId, details: { at: new Date().toISOString(), groups: remaining } });
}

// Merges one group the owner confirmed, with the words they settled on. The
// original facts are kept in the record, so a merge can be undone by hand.
export async function mergeGroup(db: SupabaseClient, brandId: string, actorId: string, group: { keep: string; remove: string[] }, words: { title: string; body: string }): Promise<{ ok: boolean; message: string }> {
  const ids = [group.keep, ...group.remove];
  const { data } = await db.from("personal_knowledge").select("id, title, body, tags").eq("brand_id", brandId).in("id", ids);
  const facts = (data ?? []) as { id: string; title: string; body: string; tags: string[] | null }[];
  if (facts.length !== ids.length) return { ok: false, message: "Some of these facts have changed or gone since; look again." };
  const tags = afterWordsChanged(mergedTags(facts.map((f) => f.tags), TAGGED_MARK));
  const { error } = await db.from("personal_knowledge").update({ title: words.title, body: words.body, tags, verified: true }).eq("id", group.keep).eq("brand_id", brandId);
  if (error) return { ok: false, message: error.message };
  await db.from("personal_knowledge").delete().in("id", group.remove).eq("brand_id", brandId);
  await clearFingerprint(db, [group.keep]);
  await db.from("audit_logs").insert({ brand_id: brandId, actor_id: actorId, actor_type: "user", action: MERGED_ACTION, entity_type: "brand", entity_id: brandId, details: { into: words.title, originals: facts.map((f) => ({ title: f.title, body: f.body })), at: new Date().toISOString() } });
  await dropSuggestion(db, brandId, ids);
  return { ok: true, message: `Merged ${ids.length} facts into “${words.title}”.` };
}

export async function dismissGroup(db: SupabaseClient, brandId: string, actorId: string, ids: string[]): Promise<void> {
  await db.from("audit_logs").insert({ brand_id: brandId, actor_id: actorId, actor_type: "user", action: NOT_DUPLICATES_ACTION, entity_type: "brand", entity_id: brandId, details: { ids } });
  await dropSuggestion(db, brandId, ids);
}
