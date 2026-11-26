// A campaign at a glance, for the Campaigns list and the campaign's own page:
// where it stands in time (running, upcoming, finished, by its dates) and how
// many of its posts are at each point of the flow. Pure: tested directly.

import type { Stage } from "@/lib/content/stage";

export type Timing = "running" | "upcoming" | "finished";
type Dated = { status: string; starts_on: string | null; ends_on: string | null };

export const TIMING_LABEL: Record<Timing, string> = { running: "Running", upcoming: "Upcoming", finished: "Finished" };

// By its dates (today in the brand's time zone); a campaign marked done or
// archived is finished whatever its dates; one with no dates runs until it ends.
export function campaignTiming(c: Dated, today: string): Timing {
  if (c.status === "done" || c.status === "archived") return "finished";
  if (c.ends_on && c.ends_on < today) return "finished";
  if (c.starts_on && c.starts_on > today) return "upcoming";
  return "running";
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// "Ends in 3 days", "Starts tomorrow", "Finished 2 Dec"…
export function timingText(c: Dated, today: string): string {
  const timing = campaignTiming(c, today);
  if (timing === "upcoming" && c.starts_on) {
    const n = daysBetween(today, c.starts_on);
    return n === 1 ? "Starts tomorrow" : `Starts in ${n} days`;
  }
  if (timing === "finished") return c.ends_on && c.ends_on < today ? `Finished ${short(c.ends_on)}` : "Finished";
  if (!c.ends_on) return "No end date";
  const n = daysBetween(today, c.ends_on);
  return n === 0 ? "Ends today" : n === 1 ? "Ends tomorrow" : `Ends in ${n} days`;
}

// The points of the flow shown per campaign, in order.
export const CAMPAIGN_STAGES = [
  { key: "needs_script", label: "Needs a script", tone: "border-warn text-warn" },
  { key: "writing", label: "Being written", tone: "" },
  { key: "needs_revision", label: "Needs your edits", tone: "border-danger text-danger" },
  { key: "awaiting", label: "Awaiting approval", tone: "border-warn text-warn" },
  { key: "building", label: "Video being made", tone: "" },
  { key: "ready", label: "Ready to schedule", tone: "border-warn text-warn" },
  { key: "reserve", label: "Reserve", tone: "border-accent text-accent" },
  { key: "scheduled", label: "Scheduled", tone: "border-accent text-accent" },
  { key: "failed", label: "Publishing failed", tone: "border-danger text-danger" },
  { key: "published", label: "Published", tone: "border-ok text-ok" },
] as const;
export type CampaignStageKey = (typeof CAMPAIGN_STAGES)[number]["key"];

// Where a post of the campaign is. A post not written yet "needs a script"
// when the campaign is written with ChatGPT; otherwise the app's AI writes it.
export function stageKey(stage: Stage, chat: boolean): CampaignStageKey | null {
  switch (stage) {
    case "draft":
      return chat ? "needs_script" : "writing";
    case "in_review":
      return "writing";
    case "needs_revision":
      return "needs_revision";
    case "ready_for_approval":
      return "awaiting";
    case "building":
      return "building";
    case "ready_to_schedule":
      return "ready";
    case "reserve":
      return "reserve";
    case "scheduled":
      return "scheduled";
    case "publish_failed":
      return "failed";
    case "published":
      return "published";
    default:
      return null;
  }
}

export type StageCount = { key: CampaignStageKey; label: string; tone: string; count: number };

// How many posts are at each point (rejected posts are not counted).
export function countStages(stages: Stage[], chat: boolean): { total: number; published: number; counts: StageCount[] } {
  const by = new Map<CampaignStageKey, number>();
  let total = 0;
  for (const stage of stages) {
    const key = stageKey(stage, chat);
    if (!key) continue;
    total += 1;
    by.set(key, (by.get(key) ?? 0) + 1);
  }
  return { total, published: by.get("published") ?? 0, counts: CAMPAIGN_STAGES.map((s) => ({ ...s, count: by.get(s.key) ?? 0 })) };
}

// Search and filters of the Campaigns list.
export type CampaignFilter = { q: string; show: Timing | "all"; writer: "any" | "app" | "chat"; sort: "start" | "newest" | "name" };
export function parseCampaignFilter(p: Record<string, string | string[] | undefined>): CampaignFilter {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const show = one(p.show);
  const writer = one(p.writer);
  const sort = one(p.sort);
  return {
    q: one(p.q).replace(/\s+/g, " ").trim().slice(0, 80),
    show: show === "running" || show === "upcoming" || show === "finished" ? show : "all",
    writer: writer === "app" || writer === "chat" ? writer : "any",
    sort: sort === "newest" || sort === "name" ? sort : "start",
  };
}

type Listed = Dated & { id: string; name: string; objective: string | null; brief: string | null; created_at: string };

export function filterCampaigns<T extends Listed>(list: T[], f: CampaignFilter, today: string, chatOf: (id: string) => boolean): T[] {
  const words = f.q.toLowerCase().split(" ").filter(Boolean);
  const out = list.filter((c) => {
    if (f.show !== "all" && campaignTiming(c, today) !== f.show) return false;
    if (f.writer !== "any" && chatOf(c.id) !== (f.writer === "chat")) return false;
    if (words.length === 0) return true;
    const text = `${c.name} ${c.objective ?? ""} ${c.brief ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  if (f.sort === "name") return out.sort(byName);
  if (f.sort === "newest") return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  // By date: running and upcoming by start (soonest first), finished by end (latest first).
  const rank: Record<Timing, number> = { running: 0, upcoming: 1, finished: 2 };
  return out.sort((a, b) => {
    const ta = campaignTiming(a, today);
    const tb = campaignTiming(b, today);
    if (ta !== tb) return rank[ta] - rank[tb];
    if (ta === "finished") return (b.ends_on ?? "").localeCompare(a.ends_on ?? "") || byName(a, b);
    return (a.starts_on ?? "0000").localeCompare(b.starts_on ?? "0000") || byName(a, b);
  });
}
