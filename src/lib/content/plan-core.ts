import { eventsBetween, seasonalRule, type PlanEvent } from "@/lib/campaigns/seasonal";
import { seriesPlanRule } from "./series";

// Planning a campaign in a free chat app: the app writes the request (the
// brand, its pillars, what it has already posted, the campaign brief), the
// chat app answers with post ideas, the answer is pasted back and the posts
// are created on the shared calendar, ready to be written in a batch. Pure:
// used on the page (copying) and on the server (reading the answer).

export const PLAN_FORMATS = ["short_video", "carousel", "text", "long_video"] as const;
export type PlanFormat = (typeof PLAN_FORMATS)[number];
export type PlannedIdea = { title: string; angle: string; format: PlanFormat; pillar: string };

export function planPrompt(input: { context: string; pillars: string[]; recent: string[]; name: string; brief: string; from: string; to: string; count: number; events?: PlanEvent[]; seriesTitles?: string[] }): string {
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(input.from) && /^\d{4}-\d{2}-\d{2}$/.test(input.to);
  const days = dated ? Math.max(1, Math.round((Date.parse(input.to) - Date.parse(input.from)) / 86_400_000) + 1) : 30;
  // Recurring series get their next episodes, when the campaign's topics fit them.
  const series = input.seriesTitles ? seriesPlanRule({ titles: input.seriesTitles, days, pillars: input.pillars }) : "";
  // The festivals and events that fall in the campaign's own dates.
  const events = input.events && /^\d{4}-\d{2}-\d{2}$/.test(input.from) && /^\d{4}-\d{2}-\d{2}$/.test(input.to) ? eventsBetween(input.events, input.from, input.to) : [];
  return [
    input.context,
    "## Plan a campaign",
    `Campaign: ${input.name || "(no name yet)"}`,
    `Dates: ${input.from} to ${input.to}`,
    `Number of posts: ${input.count}`,
    `What it is about: ${input.brief || "(choose a strong theme for this brand and audience)"}`,
    `Pillars (use these names exactly): ${input.pillars.join("; ")}`,
    input.recent.length ? `Posts the brand has published or approved to go out (${input.recent.length}). Do not repeat any of them, not even in other words or from another angle that makes the same point:\n${input.recent.map((t) => `- ${t}`).join("\n")}` : "",
    events.length ? seasonalRule(input.from, 0, events, { from: input.from, to: input.to }) : "",
    series ? `${series}\nThe episodes count towards the number of posts; leave a series out only if the campaign's theme has nothing to do with it.` : "",
    "Plan exactly that many posts: each one a specific, useful topic for this audience, different from every other and from the posts above. Before answering, check each topic against the list above and replace any that makes the same point. Mix the formats: mostly short videos (45-55 seconds), some carousels, and at most one long video.",
    'Reply with ONLY a JSON array, no other words and no code fences: [{"title": "the post title, under 70 characters", "angle": "one sentence: the point of the post and what the viewer learns", "format": "short_video" | "carousel" | "text" | "long_video", "pillar": "one of the pillar names"}]',
  ]
    .filter(Boolean)
    .join("\n\n");
}

const titleKey = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

// The "do not repeat" list for the prompt. When the campaign starts again, the
// posts being replaced are left out: their subjects may be planned again.
export function recentFor(recent: string[], replacing: boolean, replaceTitles: string[]): string[] {
  if (!replacing || replaceTitles.length === 0) return recent;
  const gone = new Set(replaceTitles.map(titleKey));
  return recent.filter((t) => !gone.has(titleKey(t)));
}

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// The ideas in a pasted answer (words or code fences around it are fine).
export function parseIdeas(text: string): PlannedIdea[] {
  const body = String(text ?? "").replace(/```(?:json)?/gi, "");
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let list: unknown;
  try {
    list = JSON.parse(body.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: PlannedIdea[] = [];
  for (const raw of list) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const title = clean(o.title, 150);
    if (title.length < 6 || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    const f = clean(o.format, 20).toLowerCase().replace(/[\s-]+/g, "_");
    const format = (PLAN_FORMATS as readonly string[]).includes(f) ? (f as PlanFormat) : f === "short" || f === "video" || f === "reel" ? "short_video" : "short_video";
    out.push({ title, angle: clean(o.angle, 500), format, pillar: clean(o.pillar, 80) });
  }
  return out.slice(0, 120);
}

// The pillar an idea names (exact, then by its first words), or null.
export function matchPillar(name: string, pillars: { id: string; name: string }[]): string | null {
  const n = name.toLowerCase().trim();
  if (!n) return null;
  const exact = pillars.find((p) => p.name.toLowerCase() === n);
  if (exact) return exact.id;
  const near = pillars.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase()));
  return near?.id ?? null;
}
