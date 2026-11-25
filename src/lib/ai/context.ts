import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrandDocument, Pillar } from "@/lib/types";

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
  const recorded = (k.updated_at ?? k.created_at ?? "").slice(0, 10);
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

export async function loadBrandContext(
  supabase: SupabaseClient,
  brandId: string,
  includePersonalKnowledge: boolean,
): Promise<BrandContext> {
  const [brand, constitution, pillars, knowledge] = await Promise.all([
    supabase.from("brands").select("name, primary_language").eq("id", brandId).single(),
    supabase.from("brand_documents").select("*").eq("brand_id", brandId).eq("kind", "constitution").eq("status", "approved").maybeSingle(),
    // A fixed order keeps the context identical from call to call, which is
    // what lets Claude serve it from its prompt cache.
    supabase.from("content_pillars").select("*").eq("brand_id", brandId).order("sort_order", { ascending: true }).order("created_at", { ascending: true }).order("id", { ascending: true }),
    supabase.from("personal_knowledge").select("kind, title, body, tags, created_at, updated_at").eq("brand_id", brandId).eq("verified", true).order("created_at", { ascending: true }).order("id", { ascending: true }),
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
  });
}
