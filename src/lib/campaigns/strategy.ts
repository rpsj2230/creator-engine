// Prompts and output rules for the campaign strategist. Pure: no network, no
// database, so the validation rules can be tested directly.

export type StrategyContext = {
  brandName: string;
  today: string;
  constitutionSummary: string;
  pillars: { id: string; name: string; share: number; parentName: string | null }[];
  research: { title: string; source: string; publishedAt: string | null }[];
  history: { title: string; status: string; date: string | null; pillar: string | null; campaign: string | null }[];
  campaigns: { name: string; status: string; startsOn: string | null; endsOn: string | null }[];
  media: { id: string; kind: string; title: string; description: string | null; tags: string[] }[];
  focus?: { name: string; brief: string | null; objective: string | null; research: string[]; mediaIds: string[] };
};

export type Proposal = {
  name: string;
  objective: string;
  brief: string;
  pillarId: string | null;
  startDate: string;
  endDate: string;
  targetCount: number;
  rationale: string;
  ideaTitles: string[];
  mediaIds: string[];
  researchTopics: string[];
};

export type GeneratedIdea = { title: string; angle: string | null; pillarId: string | null };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function list(value: unknown, min: number, max: number, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length >= min && v.length <= max)
    .slice(0, limit);
}

function pillarIdByName(name: unknown, ctx: StrategyContext): string | null {
  if (typeof name !== "string") return null;
  const wanted = name.trim().toLowerCase();
  const match = ctx.pillars.find((p) => p.name.toLowerCase() === wanted);
  return match ? match.id : null;
}

export function buildStrategyPrompt(ctx: StrategyContext, task: "propose" | "ideas"): string {
  const pillars = ctx.pillars
    .map((p) => `- ${p.parentName ? `${p.parentName} > ` : ""}${p.name}: ${p.share}% of content (id ${p.id})`)
    .join("\n");
  const research = ctx.research.length
    ? ctx.research.map((r) => `- ${r.title} | ${r.source}${r.publishedAt ? ` | ${r.publishedAt.slice(0, 10)}` : ""}`).join("\n")
    : "None collected yet.";
  const history = ctx.history.length
    ? ctx.history.map((h) => `- ${h.title} | ${h.status} | ${h.date ?? "no date"} | ${h.pillar ?? "no pillar"}${h.campaign ? ` | campaign: ${h.campaign}` : ""}`).join("\n")
    : "Nothing posted or planned in the last six months.";
  const campaigns = ctx.campaigns.length
    ? ctx.campaigns.map((c) => `- ${c.name} | ${c.status} | ${c.startsOn ?? "?"} to ${c.endsOn ?? "?"}`).join("\n")
    : "None yet.";
  const media = ctx.media.length
    ? ctx.media.map((m) => `- id ${m.id} | ${m.kind} | ${m.title}${m.description ? ` | ${m.description}` : ""}${m.tags.length ? ` | tags: ${m.tags.join(", ")}` : ""}`).join("\n")
    : "The library is empty.";

  const shared = `Brand: ${ctx.brandName}. Today: ${ctx.today}.
Approved Brand Constitution (summary):
${ctx.constitutionSummary || "Not approved yet."}

Approved content pillars:
${pillars || "None approved yet."}

Recent research (market and news signals):
${research}

Posts already made or planned (last six months):
${history}

Existing campaigns:
${campaigns}

Owner media library:
${media}`;

  if (task === "ideas" && ctx.focus) {
    const f = ctx.focus;
    return `${shared}

CAMPAIGN TO FILL: ${f.name}
Objective: ${f.objective ?? "not set"}
Brief: ${f.brief ?? "not set"}
Research for this campaign:
${f.research.length ? f.research.map((r) => `- ${r}`).join("\n") : "None yet."}
Media attached to this campaign (ids): ${f.mediaIds.join(", ") || "none"}

Generate 8 to 15 distinct post ideas for this campaign. Reply with only a JSON object:
{"ideas": [{"title": string, "angle": string, "pillar": string}]}
"pillar" must be the exact name of one approved pillar.`;
  }

  return `${shared}

Propose up to 3 new campaigns for the next 30 to 60 days. Each must fit the approved pillar shares overall, build on the research above where possible, avoid repeating recent posts, and use owner media only where it fits. Reply with only a JSON object:
{"campaigns": [{"name": string, "objective": string, "brief": string, "pillar": string, "start_date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD", "target_count": number, "rationale": string, "idea_titles": string[], "media_ids": string[], "research_topics": string[]}]}
"pillar" must be an exact approved pillar name. "media_ids" only from the library list. "research_topics" are short news search topics to follow for this campaign.`;
}

export function parseProposals(text: string, ctx: StrategyContext, extractJson: (t: string) => Record<string, unknown> | null): Proposal[] {
  const data = extractJson(text);
  if (!data || !Array.isArray(data.campaigns)) return [];
  const offered = new Set(ctx.media.map((m) => m.id));
  const proposals: Proposal[] = [];
  for (const raw of data.campaigns.slice(0, 3)) {
    if (typeof raw !== "object" || raw === null) continue;
    const c = raw as Record<string, unknown>;
    const name = clean(c.name, 120);
    if (name.length < 2) continue;
    const today = ctx.today;
    const start = typeof c.start_date === "string" && ISO_DATE.test(c.start_date) ? c.start_date : today;
    let end = typeof c.end_date === "string" && ISO_DATE.test(c.end_date) ? c.end_date : "";
    if (!end || end < start) {
      end = new Date(Date.parse(`${start}T00:00:00Z`) + 29 * 86_400_000).toISOString().slice(0, 10);
    }
    const target = Number(c.target_count);
    proposals.push({
      name,
      objective: clean(c.objective, 300),
      brief: clean(c.brief, 2000),
      pillarId: pillarIdByName(c.pillar, ctx),
      startDate: start,
      endDate: end,
      targetCount: Number.isInteger(target) ? Math.min(40, Math.max(1, target)) : 12,
      rationale: clean(c.rationale, 600),
      ideaTitles: list(c.idea_titles, 5, 200, 40),
      mediaIds: list(c.media_ids, 1, 100, 30).filter((id) => offered.has(id)),
      researchTopics: list(c.research_topics, 2, 80, 5),
    });
  }
  return proposals;
}

export function parseIdeas(text: string, ctx: StrategyContext, extractJson: (t: string) => Record<string, unknown> | null): GeneratedIdea[] {
  const data = extractJson(text);
  if (!data || !Array.isArray(data.ideas)) return [];
  const out: GeneratedIdea[] = [];
  for (const raw of data.ideas.slice(0, 15)) {
    if (typeof raw !== "object" || raw === null) continue;
    const i = raw as Record<string, unknown>;
    const title = clean(i.title, 200);
    if (title.length < 5) continue;
    out.push({ title, angle: clean(i.angle, 500) || null, pillarId: pillarIdByName(i.pillar, ctx) });
  }
  return out;
}
