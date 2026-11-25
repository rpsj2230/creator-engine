// Prompts and output rules for the campaign strategist. Pure: no network, no
// database, so the validation rules can be tested directly.
import { techTrackRuleWithResearch } from "./tech-track";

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
  // This month's topics for the technical track (one campaign each month).
  techTopics?: string[];
  // What the owner asked the campaigns to be about, when they said.
  direction?: string;
  // Recent technical news, for the technical campaign.
  techResearch?: string[];
  // Festivals, holidays and seasons coming up (the owner's standing rule).
  seasonal?: string;
};

export type Proposal = {
  name: string;
  objective: string;
  brief: string;
  audience: string;
  keyPoints: string;
  examples: string;
  avoidNotes: string;
  callToAction: string;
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

// Campaigns are planned a month ahead: the monthly run covers the next calendar month.
export function nextMonthWindow(todayIso: string): { start: string; end: string } {
  const [y, m] = todayIso.split("-").map(Number);
  return {
    start: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
    end: new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10),
  };
}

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

// Posts that need the creator's own memories or tests can only be finished by
// asking them, so few are planned: the app should run without the owner.
export const PERSONAL_TOPICS_RULE =
  "Personal topics: the creator rarely has time to answer questions, and the writer never invents their experience. Write idea titles as guides, explainers, checklists, myths, comparisons and \"what newcomers usually find\" posts that can be written honestly from sources and general knowledge, not in the first person (no \"I\", \"my\", \"what I learned\", \"I tested\"). At most one idea per campaign may be the creator's own story or test, and only when the campaign is clearly about their life.";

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

Generate 8 to 15 distinct post ideas for this campaign. Each must be clearly different from every post listed above (not the same point in other words).
${ctx.seasonal ? `${ctx.seasonal}\nWhere one of these events falls within this campaign's dates and fits its subject, include an idea for it.\n` : ""}${PERSONAL_TOPICS_RULE}
Reply with only a JSON object:
{"ideas": [{"title": string, "angle": string, "pillar": string}]}
"pillar" must be the exact name of one approved pillar.`;
  }

  return `${shared}

Plan for next month. Propose up to 3 campaigns whose dates fall within ${nextMonthWindow(ctx.today).start} to ${nextMonthWindow(ctx.today).end}. Each must fit the approved pillar shares overall, build on the research above, avoid repeating recent posts, and use owner media only where it fits. Make the brief detailed: who it is for, what must be covered, concrete examples and local details to use, what to avoid, and the call to action.
${PERSONAL_TOPICS_RULE}
${ctx.direction ? `\nThe owner's direction (follow it closely; it takes priority over the usual mix): ${ctx.direction}\nAt least one campaign must do exactly what the owner asked, with idea titles that match it. If the owner gives dates, use exactly those dates (any date from today, ${ctx.today}, is allowed), and set target_count to what fits them at no more than 3 posts a day.\n` : ""}${ctx.techTopics && ctx.techTopics.length > 0 && !ctx.direction ? `\n${techTrackRuleWithResearch(ctx.techTopics, ctx.techResearch ?? [])}\n` : ""}${ctx.seasonal ? `\n${ctx.seasonal}\nWhen these events fall in next month, at least one campaign (or a share of a campaign's ideas) covers them, dated before each event.\n` : ""}
Reply with only a JSON object:
{"campaigns": [{"name": string, "objective": string, "brief": string, "audience": string, "key_points": string, "examples": string, "avoid": string, "call_to_action": string, "pillar": string, "start_date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD", "target_count": number, "rationale": string, "idea_titles": string[], "media_ids": string[], "research_topics": string[]}]}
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
    // The monthly plan covers next month. When the owner gave a direction,
    // any dates from today on are kept, so "from 26 Nov to 1 Dec" stays as asked.
    const window = nextMonthWindow(ctx.today);
    const earliest = ctx.direction ? ctx.today : window.start;
    const start = typeof c.start_date === "string" && ISO_DATE.test(c.start_date) && c.start_date >= earliest ? c.start_date : earliest;
    let end = typeof c.end_date === "string" && ISO_DATE.test(c.end_date) ? c.end_date : "";
    if (!end || end < start) {
      end = new Date(Date.parse(`${start}T00:00:00Z`) + 29 * 86_400_000).toISOString().slice(0, 10);
    }
    // Never more than three months long.
    const latest = new Date(Date.parse(`${start}T00:00:00Z`) + 92 * 86_400_000).toISOString().slice(0, 10);
    if (end > latest) end = latest;
    const target = Number(c.target_count);
    proposals.push({
      name,
      objective: clean(c.objective, 300),
      brief: clean(c.brief, 2000),
      audience: clean(c.audience, 300),
      keyPoints: clean(c.key_points, 1500),
      examples: clean(c.examples, 1500),
      avoidNotes: clean(c.avoid, 800),
      callToAction: clean(c.call_to_action, 300),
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
