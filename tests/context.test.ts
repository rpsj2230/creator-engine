import { describe, expect, it } from "vitest";
import { assembleBrandContext, ContextIncompleteError } from "@/lib/ai/context";
import { buildConstitutionProposal } from "@/lib/constitution";
import type { BrandDocument, DiscoveryQuestion, Pillar } from "@/lib/types";

const pillar = (over: Partial<Pillar>): Pillar => ({
  id: "p",
  brand_id: "b",
  parent_id: null,
  name: "AI",
  slug: "ai",
  description: null,
  target_share: 50,
  sort_order: 0,
  provenance: "approved_decision",
  status: "approved",
  ...over,
});
const constitution: BrandDocument = {
  id: "d",
  brand_id: "b",
  kind: "constitution",
  version: 3,
  status: "approved",
  content: { sections: [{ key: "mission", title: "Mission", body: "Teach AI simply.", provenance: "owner_confirmed" }], open_items: [] },
  summary: null,
  source: null,
  reason: null,
  approved_at: "2026-01-01T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
};
const input = {
  brandName: "Test",
  primaryLanguage: "English",
  constitution,
  pillars: [pillar({}), pillar({ id: "c", parent_id: "p", name: "Agents", target_share: 15 })],
  knowledge: [{ kind: "experience", title: "Moved abroad", body: "In 2019." }],
  includePersonalKnowledge: true,
};

describe("assembleBrandContext", () => {
  it("refuses to build context without an approved constitution", () => {
    expect(() => assembleBrandContext({ ...input, constitution: null })).toThrow(ContextIncompleteError);
  });

  it("refuses to build context without approved pillars", () => {
    expect(() => assembleBrandContext({ ...input, pillars: [pillar({ status: "proposed" })] })).toThrow(/no approved content pillars/);
  });

  it("includes the constitution, pillar shares and verified knowledge", () => {
    const context = assembleBrandContext(input);
    expect(context.constitutionVersion).toBe(3);
    expect(context.text).toContain("Teach AI simply.");
    expect(context.text).toContain("- AI: 50%");
    expect(context.text).toContain("  - Agents: 15%");
    expect(context.text).toContain("Moved abroad");
    expect(context.containsPersonalData).toBe(true);
  });

  it("leaves personal knowledge out for agents that do not need it", () => {
    const context = assembleBrandContext({ ...input, includePersonalKnowledge: false });
    expect(context.text).not.toContain("Moved abroad");
    expect(context.containsPersonalData).toBe(false);
  });

  it("tells the agent not to invent experiences when none are recorded", () => {
    const context = assembleBrandContext({ ...input, knowledge: [] });
    expect(context.text).toContain("Do not write any personal experience");
  });
});

describe("buildConstitutionProposal", () => {
  const question = (key: string, prompt: string): DiscoveryQuestion => ({
    id: key,
    brand_id: null,
    stage: "s",
    stage_order: 1,
    sort_order: 1,
    key,
    prompt,
    help_text: null,
    answer_type: "long_text",
    options: null,
  });

  it("uses only what the owner answered and lists the rest as open items", () => {
    const content = buildConstitutionProposal(
      [question("mission", "Why?"), question("positioning", "Known for?")],
      [{ question_id: "mission", status: "answered", answer: "To teach." }, { question_id: "positioning", status: "skipped", answer: null }],
      [],
    );
    expect(content.sections).toHaveLength(1);
    expect(content.sections[0].body).toContain("To teach.");
    expect(content.sections[0].provenance).toBe("owner_confirmed");
    expect(content.open_items).toEqual(["Known for?"]);
  });

  it("marks unapproved pillar allocation as awaiting approval", () => {
    const content = buildConstitutionProposal(
      [question("formats", "Formats?")],
      [{ question_id: "formats", status: "answered", answer: ["Carousel"] }],
      [pillar({ status: "proposed", provenance: "recommendation_pending" })],
    );
    const allocation = content.sections.find((s) => s.key === "allocation");
    expect(allocation?.provenance).toBe("recommendation_pending");
    expect(allocation?.body).toContain("AI: 50%");
  });
});
