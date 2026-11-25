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

type KnowledgeRow = { kind: string; title: string; body: string };

// Pure assembly and validation, separated from data loading so the
// completeness rules can be tested directly.
export function assembleBrandContext(input: {
  brandName: string;
  primaryLanguage: string;
  constitution: BrandDocument | null;
  pillars: Pillar[];
  knowledge: KnowledgeRow[];
  includePersonalKnowledge: boolean;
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

  const knowledge = input.includePersonalKnowledge ? input.knowledge : [];
  if (input.includePersonalKnowledge) {
    parts.push("## Verified personal knowledge from the owner");
    parts.push(
      knowledge.length > 0
        ? knowledge.map((k) => `- (${k.kind}) ${k.title}: ${k.body}`).join("\n")
        : "None recorded. Do not write any personal experience, story or opinion on the owner's behalf.",
    );
    parts.push("Only the items above may be presented as the owner's experience. Never invent or embellish one.");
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
    supabase.from("personal_knowledge").select("kind, title, body").eq("brand_id", brandId).eq("verified", true).order("created_at", { ascending: true }).order("id", { ascending: true }),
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
