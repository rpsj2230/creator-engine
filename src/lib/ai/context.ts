import type { SupabaseClient } from "@supabase/supabase-js";
import { parseIdentity, wordRules } from "@/lib/brand-kit/identity";
import { visualRulesText } from "@/lib/media/visual-rules";
import type { BrandDocument, Pillar } from "@/lib/types";
import { CORE_LIMIT, CORE_TAG, recordedOn, RELEVANT_LIMIT, RETRIEVAL_THRESHOLD, selectFacts, topicsOf, topicTag, type ScoredFact } from "@/lib/knowledge/topics";

export class ContextIncompleteError extends Error {
  constructor(readonly missing: string[]) {
    super(`Brand context is incomplete: ${missing.join("; ")}`);
  }
}

export type BrandContext = {
  text: string;
  constitutionVersion: number;
  containsPersonalData: boolean;
};

type KnowledgeRow = { kind: string; title: string; body: string; tags?: string[] | null; updated_at?: string | null; created_at?: string | null };

// Facts that can change (prices, rules, "now") are used only with their date
// and only while fresh; past events ("moved in 2019") stay true and are kept.
const TIME_SENSITIVE = "time-sensitive";
const FRESH_MONTHS = 12;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""} ${iso.slice(0, 4)}`.trim();
export function knowledgeLine(k: KnowledgeRow, now: Date): string | null {
  const recorded = recordedOn(k);
  const changes = (k.tags ?? []).includes(TIME_SENSITIVE);
  if (changes && recorded) {
    const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - FRESH_MONTHS, now.getUTCDate())).toISOString().slice(0, 10);
    if (recorded < cutoff) return null;
  }
  const when = recorded ? ` [recorded ${monthYear(recorded)}${changes ? "; can change: give it as “as of” that month" : ""}]` : "";
  return `- (${k.kind}) ${k.title}: ${k.body}${when}`;
}

// Pure assembly and validation, separated from data loading so the
// completeness rules can be tested directly.
export function assembleBrandContext(input: {
  brandName: string;
  primaryLanguage: string;
  constitution: BrandDocument | null;
  pillars: Pillar[];
  knowledge: KnowledgeRow[];
  includePersonalKnowledge: boolean;
  // The Brand Kit's word rules ("say X, never Y"), for every agent.
  wordRules?: string;
  visualRules?: string;
  now?: Date;
}): BrandContext {
  const missing: string[] = [];
  if (!input.constitution) missing.push("no approved Brand Constitution");
  else if (input.constitution.content.sections.length === 0) missing.push("the approved Brand Constitution is empty");
  const approvedPillars = input.pillars.filter((p) => p.status === "approved");
  if (approvedPillars.length === 0) missing.push("no approved content pillars");
  // Agents must never work from guesses: without the essentials the workflow
  // stops and the owner is told, rather than generating off-brand content.
  if (missing.length > 0 || !input.constitution) throw new ContextIncompleteError(missing);

  const parts: string[] = [
    `# Brand context for ${input.brandName}`,
    "Authority order: owner instruction > approved Brand Constitution > approved strategy > owner feedback > verified personal knowledge > performance observations > AI recommendations > AI assumptions. Never let a lower level override a higher one.",
    `Primary language: ${input.primaryLanguage}`,
    `## Brand Constitution (approved version ${input.constitution.version})`,
    ...input.constitution.content.sections.map((s) => `### ${s.title}\n${s.body}`),
    "## Approved content pillars and target share of total content",
  ];
  for (const pillar of approvedPillars.filter((p) => !p.parent_id).sort((a, b) => a.sort_order - b.sort_order)) {
    parts.push(`- ${pillar.name}: ${Number(pillar.target_share)}%`);
    for (const child of approvedPillars.filter((p) => p.parent_id === pillar.id).sort((a, b) => a.sort_order - b.sort_order)) {
      parts.push(`  - ${child.name}: ${Number(child.target_share)}%`);
    }
  }

  if (input.wordRules) parts.push("## Brand words (from the Brand Kit; they apply to every title, hook, script, caption and slide)", input.wordRules);
  if (input.visualRules) parts.push("## Visual rules (from the Brand Kit; strict and permanent, for every scene, picture, thumbnail and slide you plan or describe)", input.visualRules);

  const now = input.now ?? new Date();
  const lines = input.includePersonalKnowledge ? input.knowledge.map((k) => knowledgeLine(k, now)).filter((l): l is string => l !== null) : [];
  const knowledge = input.includePersonalKnowledge ? input.knowledge : [];
  if (input.includePersonalKnowledge) {
    parts.push("## Verified personal knowledge from the owner");
    parts.push(lines.length > 0 ? lines.join("\n") : "None recorded. Do not write any personal experience, story or opinion on the owner's behalf.");
    parts.push(
      "Only the items above may be presented as the owner's experience. Never invent or embellish one. Each shows when it was recorded: a past event stays true, but a price, cost, rule or anything true “now” is given as “as of” its recorded month, never as today's figure.",
    );
  }
  return {
    text: parts.join("\n\n"),
    constitutionVersion: input.constitution.version,
    containsPersonalData: knowledge.length > 0,
  };
}

// `focus` is what the work is about (a post's title, angle and campaign).
// While Personal knowledge is small every fact is sent; past the threshold
// the agent gets the core profile, the boundaries and the facts that match
// the focus (see knowledge/topics), so the context stays the same size
// however many facts there are.
export async function loadBrandContext(
  supabase: SupabaseClient,
  brandId: string,
  includePersonalKnowledge: boolean,
  focus?: string,
): Promise<BrandContext> {
  const [brand, constitution, pillars, knowledge, kit] = await Promise.all([
    supabase.from("brands").select("name, primary_language").eq("id", brandId).single(),
    supabase.from("brand_documents").select("*").eq("brand_id", brandId).eq("kind", "constitution").eq("status", "approved").maybeSingle(),
    // A fixed order keeps the context identical from call to call, which is
    // what lets Claude serve it from its prompt cache.
    supabase.from("content_pillars").select("*").eq("brand_id", brandId).order("sort_order", { ascending: true }).order("created_at", { ascending: true }).order("id", { ascending: true }),
    includePersonalKnowledge ? loadKnowledge(supabase, brandId, focus) : Promise.resolve({ data: [], error: null }),
    supabase.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle(),
  ]);
  const failed = brand.error ?? constitution.error ?? pillars.error ?? knowledge.error;
  // A retrieval failure is not the same as missing context, but it has the
  // same consequence: the agent must not run.
  if (failed || !brand.data) throw new ContextIncompleteError([`brand memory could not be read (${failed?.message ?? "brand not found"})`]);
  return assembleBrandContext({
    brandName: brand.data.name,
    primaryLanguage: brand.data.primary_language,
    constitution: (constitution.data as BrandDocument | null) ?? null,
    pillars: (pillars.data ?? []) as Pillar[],
    knowledge: (knowledge.data ?? []) as KnowledgeRow[],
    includePersonalKnowledge,
    wordRules: wordRules(parseIdentity((kit.data as { identity?: unknown } | null)?.identity)),
    visualRules: (() => {
      const identity = parseIdentity((kit.data as { identity?: unknown } | null)?.identity);
      return visualRulesText(identity.visualRules, identity.blockedVisuals);
    })(),
  });
}

type KnowledgeQuery = { data: KnowledgeRow[] | null; error: { message: string } | null };
const KNOWLEDGE_COLUMNS = "id, kind, title, body, tags, created_at, updated_at";

// Every verified fact while there are few; past the threshold, a selection.
async function loadKnowledge(supabase: SupabaseClient, brandId: string, focus?: string): Promise<KnowledgeQuery> {
  const verified = () => supabase.from("personal_knowledge").select(KNOWLEDGE_COLUMNS).eq("brand_id", brandId).eq("verified", true);
  const { count, error: countError } = await supabase.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("verified", true);
  if (countError) return { data: null, error: countError };
  // Meaning search (Settings): "on" uses it now, "auto" from 2,000 facts.
  const vectors = await import("@/lib/knowledge/vectors");
  const { vectorsActive } = await import("@/lib/knowledge/vectors-core");
  const meaning = vectorsActive(await vectors.readVectorMode(supabase, brandId), count ?? 0);
  if ((count ?? 0) <= RETRIEVAL_THRESHOLD && !(meaning && focus)) {
    const all = await verified().order("created_at", { ascending: true }).order("id", { ascending: true });
    return { data: (all.data ?? []) as KnowledgeRow[], error: all.error };
  }
  // Many facts: the core profile and boundaries always, then candidates that
  // share a topic or words with the focus, ranked; without a focus, the
  // newest facts fill the place of the matching ones.
  const topics = focus ? topicsOf(focus) : [];
  const terms = focus ? searchTerms(focus) : [];
  const [always, byTopic, byWords, recent, byMeaning] = await Promise.all([
    verified().or(`kind.eq.boundary,tags.cs.{${CORE_TAG}}`).order("created_at", { ascending: true }).limit(CORE_LIMIT + 40),
    topics.length > 0 ? verified().overlaps("tags", topics.map(topicTag)).order("updated_at", { ascending: false }).limit(400) : Promise.resolve({ data: [], error: null }),
    terms.length > 0 ? verified().textSearch("body", terms.join(" | "), { config: "english" }).limit(200) : Promise.resolve({ data: [], error: null }),
    !focus ? verified().order("updated_at", { ascending: false }).limit(RELEVANT_LIMIT) : Promise.resolve({ data: [], error: null }),
    meaning && focus ? vectors.similarFacts<KnowledgeRow & ScoredFact>(supabase, brandId, null, focus, RELEVANT_LIMIT) : Promise.resolve([] as (KnowledgeRow & ScoredFact)[]),
  ]);
  const failed = always.error ?? byTopic.error ?? recent.error;
  if (failed) return { data: null, error: failed };
  const seen = new Set<string>();
  // Meaning matches come first among the candidates: they are the closest.
  const pool = [...(always.data ?? []), ...byMeaning, ...(byTopic.data ?? []), ...(byWords.error ? [] : (byWords.data ?? [])), ...(recent.data ?? [])].filter((row) => {
    const id = (row as { id: string }).id;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }) as (KnowledgeRow & ScoredFact)[];
  // With meaning search, its matches are kept even when they share no topic
  // or word with the post; the rest are ranked as usual.
  const meant = new Set(byMeaning.map((f) => f.id));
  const chosen = focus ? selectFacts(pool, focus) : pool;
  const extra = byMeaning.filter((f) => !chosen.some((c) => c.id === f.id)).slice(0, Math.max(0, RELEVANT_LIMIT - chosen.filter((c) => meant.has(c.id)).length));
  return { data: [...chosen, ...extra], error: null };
}

// Words worth searching for in the facts (plain words, no operators).
function searchTerms(focus: string): string[] {
  const stop = new Set("the and for with from that this your you are was what which when where how about into after before their there they then than just also more most some been does can could would should will not but our out".split(" "));
  return [...new Set(focus.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !stop.has(w)))].slice(0, 12);
}
