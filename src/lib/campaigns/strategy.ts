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
  // The concept explainers to plan this month (see explainers.ts).
  explainers?: string;
  // The recurring series and their next episodes (see series.ts).
  series?: string;
  // What this audience watches longest, from the published posts' results.
  results?: string;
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
  // Each idea's format, in the order of ideaTitles (when the plan gave one).
  ideaFormats?: (IdeaFormat | null)[];
  // Each idea's angle (what it teaches, its depth points), in the same order.
  ideaAngles?: (string | null)[];
  // Suggested in ChatGPT: the campaign is written there too.
  writing?: "app" | "chat";
};

export const IDEA_FORMATS = ["short_video", "carousel", "long_video", "text"] as const;
export type IdeaFormat = (typeof IDEA_FORMATS)[number];
const ideaFormat = (v: unknown): IdeaFormat | null => {
  const f = typeof v === "string" ? v.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  if ((IDEA_FORMATS as readonly string[]).includes(f)) return f as IdeaFormat;
  if (f === "short" || f === "reel" || f === "video") return "short_video";
  if (f === "long" || f === "youtube") return "long_video";
  return null;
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

// The reply format for campaign suggestions (the app's AI and ChatGPT).
export const PROPOSAL_FORMAT = `{"campaigns": [{"name": string, "objective": string, "brief": string, "audience": string, "key_points": string, "examples": string, "avoid": string, "call_to_action": string, "pillar": string, "start_date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD", "target_count": number, "rationale": string, "ideas": [{"title": string, "format": "short_video" | "carousel" | "long_video", "angle": string}], "media_ids": string[], "research_topics": string[]}]}
"pillar" must be an exact approved pillar name. "media_ids" only from the library list. "research_topics" are short news search topics to follow for this campaign. "ideas" are the campaign's post ideas, 8 to 15, each with its format (chosen by what the topic needs: short videos for one idea, carousels of at most 8 slides for step-by-step topics people will save, at most one long video for a deep dive) and its angle (one or two sentences: what the viewer will understand, and the expert points to cover).`;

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
${campaigns}${ctx.results ? `\n\n${ctx.results}\nPlan more of what holds these viewers, and less of what loses them.` : ""}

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
${ctx.direction ? `\nThe owner's direction (follow it closely; it takes priority over the usual mix): ${ctx.direction}\nAt least one campaign must do exactly what the owner asked, with idea titles that match it. If the owner gives dates, use exactly those dates (any date from today, ${ctx.today}, is allowed), and set target_count to what fits them at no more than 3 posts a day.\n` : ""}${ctx.techTopics && ctx.techTopics.length > 0 && !ctx.direction ? `\n${techTrackRuleWithResearch(ctx.techTopics, ctx.techResearch ?? [])}\n` : ""}${ctx.explainers && !ctx.direction ? `\n${ctx.explainers}\n` : ""}${ctx.series && !ctx.direction ? `\n${ctx.series}\nPut the episodes in the campaigns whose subject fits each series (as ideas titled in the series form).\n` : ""}${ctx.seasonal ? `\n${ctx.seasonal}\nWhen these events fall in next month, at least one campaign (or a share of a campaign's ideas) covers them, dated before each event.\n` : ""}
Reply with only a JSON object:
${PROPOSAL_FORMAT}`;
}

// A suggestion's ideas: [{title, format}] (or plain titles, as older replies give them).
function ideasOf(c: Record<string, unknown>): { ideaTitles: string[]; ideaFormats: (IdeaFormat | null)[]; ideaAngles: (string | null)[] } {
  const titles: string[] = [];
  const formats: (IdeaFormat | null)[] = [];
  const angles: (string | null)[] = [];
  const seen = new Set<string>();
  const add = (title: unknown, format: unknown, angle?: unknown) => {
    const t = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
    if (t.length < 5 || t.length > 200 || seen.has(t.toLowerCase()) || titles.length >= 40) return;
    seen.add(t.toLowerCase());
    titles.push(t);
    formats.push(ideaFormat(format));
    const a = typeof angle === "string" ? angle.replace(/\s+/g, " ").trim().slice(0, 600) : "";
    angles.push(a.length >= 5 ? a : null);
  };
  if (Array.isArray(c.ideas)) {
    for (const i of c.ideas) {
      if (typeof i === "string") add(i, null);
      else add((i as Record<string, unknown> | null)?.title, (i as Record<string, unknown> | null)?.format, (i as Record<string, unknown> | null)?.angle);
    }
  }
  if (Array.isArray(c.idea_titles)) for (const t of c.idea_titles) add(t, null);
  return { ideaTitles: titles, ideaFormats: formats, ideaAngles: angles };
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
      ...ideasOf(c),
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

// How much of what was made in the last six months went to each pillar,
// next to its target share, so the plan can fill the gaps.
export function pillarMix(ctx: StrategyContext): string {
  const counts = new Map<string, number>();
  for (const h of ctx.history) if (h.pillar) counts.set(h.pillar, (counts.get(h.pillar) ?? 0) + 1);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (ctx.pillars.length === 0) return "No pillars approved yet.";
  const lines = ctx.pillars.map((p) => `- ${p.parentName ? `${p.parentName} > ` : ""}${p.name}: target ${p.share}%, made ${total ? Math.round(((counts.get(p.name) ?? 0) / total) * 100) : 0}%`);
  return [...lines, total ? "Favour the pillars furthest below their target." : "Nothing made yet: follow the targets."].join("\n");
}

// Campaign suggestions from ChatGPT (copy and paste, no AI in the app): the
// same plan the app's strategist gets, with the channel's full brand memory
// (niche, voice, the creator's verified background), how each pillar is
// covered, and a check of the last two weeks' trends when ChatGPT can search
// the web. The reply is pasted back and read like the strategist's.
export function chatStrategyPrompt(ctx: StrategyContext, brandContext: string): string {
  const plan = buildStrategyPrompt(ctx, "propose");
  const cut = plan.lastIndexOf("Reply with only a JSON object:");
  const body = cut > 0 ? plan.slice(0, cut) : plan;
  const reply = cut > 0 ? plan.slice(cut) : "";
  return [
    `You are the content strategist for ${ctx.brandName}, a social media channel. Plan its campaigns: specific, useful topics this audience will watch to the end, true to the channel's niche, voice and the creator's real background below.`,
    "# The channel",
    brandContext,
    "# The plan",
    body.trim(),
    "How well each pillar is covered (last six months):",
    pillarMix(ctx),
    "Trends (do this first): if you can search the web, look at the last 14 days of news and discussion on this channel's subjects, in the countries its audience lives in. Prefer topics with fresh, checkable news from official or reputable sources, and name the source and its date in each campaign's \"rationale\". Plan nothing you could not check. If you cannot search, use the research list above and say so in the rationale.",
    "Before you reply: check every idea against the posts already made or planned (listed above) and replace any that makes the same point, even in other words. Make each idea title specific (who it helps and what they get), not a vague theme.",
    reply.replace("Reply with only a JSON object:", "Reply with ONLY the JSON object, no other words and no code fences:"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

