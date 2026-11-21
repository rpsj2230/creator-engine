import type {
  DiscoveryAnswer,
  DiscoveryQuestion,
  DocumentContent,
  DocumentSection,
  Pillar,
} from "@/lib/types";

// Which discovery answers feed each section of the Brand Constitution.
const SECTION_PLAN: { key: string; title: string; questions: string[] }[] = [
  { key: "mission", title: "Mission and purpose", questions: ["mission", "positioning"] },
  { key: "owner", title: "Who is behind the brand", questions: ["owner_background", "existing_channels"] },
  {
    key: "audience",
    title: "Audience",
    questions: ["primary_audience", "audience_problems", "audience_level", "secondary_audience"],
  },
  { key: "voice", title: "Language and voice", questions: ["languages", "tone", "voice_examples", "voice_avoid"] },
  {
    key: "content",
    title: "Content direction",
    questions: ["pillar_priorities", "formats", "platforms", "monthly_volume"],
  },
  {
    key: "boundaries",
    title: "Boundaries and permanent rules",
    questions: ["excluded_topics", "sensitive_rules", "privacy_limits", "on_camera"],
  },
  { key: "personal", title: "Personal experience", questions: ["personal_stories", "strong_opinions", "time_available"] },
  {
    key: "business",
    title: "Business goals",
    questions: ["business_goal", "revenue_streams", "monetisation_limits", "monthly_budget"],
  },
];

function answerText(answer: DiscoveryAnswer["answer"]): string {
  if (Array.isArray(answer)) return answer.join(", ");
  return (answer ?? "").trim();
}

function pillarSection(pillars: Pillar[]): DocumentSection | null {
  const top = pillars.filter((p) => !p.parent_id).sort((a, b) => a.sort_order - b.sort_order);
  if (top.length === 0) return null;
  const lines: string[] = [];
  for (const pillar of top) {
    lines.push(`${pillar.name}: ${Number(pillar.target_share)}%`);
    for (const child of pillars
      .filter((p) => p.parent_id === pillar.id)
      .sort((a, b) => a.sort_order - b.sort_order)) {
      lines.push(`  - ${child.name}: ${Number(child.target_share)}%`);
    }
  }
  const allApproved = pillars.every((p) => p.status === "approved");
  return {
    key: "allocation",
    title: "Content pillars and allocation",
    body: lines.join("\n"),
    provenance: allApproved ? "approved_decision" : "recommendation_pending",
  };
}

// Assembles a proposed Brand Constitution strictly from what the owner has
// said. Nothing is invented: unanswered questions become open items rather
// than guesses, so the owner can see exactly what is still undecided.
export function buildConstitutionProposal(
  questions: DiscoveryQuestion[],
  answers: DiscoveryAnswer[],
  pillars: Pillar[],
): DocumentContent {
  const byKey = new Map(questions.map((q) => [q.key, q]));
  const byQuestion = new Map(answers.map((a) => [a.question_id, a]));
  const sections: DocumentSection[] = [];
  const openItems: string[] = [];

  for (const plan of SECTION_PLAN) {
    const parts: string[] = [];
    for (const key of plan.questions) {
      const question = byKey.get(key);
      if (!question) continue;
      const answer = byQuestion.get(question.id);
      const text = answer?.status === "answered" ? answerText(answer.answer) : "";
      if (text) {
        parts.push(`${question.prompt}\n${text}`);
      } else {
        openItems.push(question.prompt);
      }
    }
    if (parts.length > 0) {
      sections.push({
        key: plan.key,
        title: plan.title,
        body: parts.join("\n\n"),
        provenance: "owner_confirmed",
      });
    }
    if (plan.key === "content") {
      const allocation = pillarSection(pillars);
      if (allocation) sections.push(allocation);
    }
  }

  return { sections, open_items: openItems };
}
