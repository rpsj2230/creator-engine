import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { postStage, type Stage } from "@/lib/content/stage";
import { campaignTiming, countStages, timingText, type StageCount } from "@/lib/campaigns/overview";
import { ALERT_FILTER } from "@/lib/alerts";

// Everything the Dashboard shows, read in one place with the signed-in
// member's own access (row-level security decides what they may see).

type Brand = { id: string; role: string; timezone?: string | null };

type PostRow = {
  id: string;
  title: string;
  status: string;
  format: string | null;
  proposed_date: string | null;
  video_asset_id: string | null;
  render_status: string | null;
  slide_asset_ids: string[] | null;
  slides_status: string | null;
  pillar_id: string | null;
  campaign_id: string | null;
};
type JobRow = { content_id: string; platform: string; status: string; published_at: string | null; updated_at: string | null; external_post_id: string | null; post_url: string | null };

export type DayStrip = { date: string; label: string; capacity: number; posts: { id: string; title: string; stage: Stage }[] };
export type Dashboard = {
  today: string;
  needsYou: number;
  alerts: number;
  week: { filled: number; available: number; empty: number };
  published: { thisMonth: number; lastMonth: number };
  days: DayStrip[];
  reserveReady: number;
  pipeline: StageCount[];
  pipelineTotal: number;
  campaigns: { id: string; name: string; color: string | null; timing: string; total: number; published: number; target: number | null; counts: StageCount[]; needsYou: number }[];
  mix: { id: string; name: string; target: number; actual: number }[];
  mixTotal: number;
  production: { videosMade: number; videosFailed: number; avgHours: number | null; writers: { label: string; count: number }[]; aiCalls: number; aiFailed: number; aiCost: number; resting: string[]; restingModels: number };
  recent: { id: string; title: string; at: string; channels: { platform: string; url: string | null; label: string }[] }[];
  setup: { discovery: { answered: number; total: number }; constitution: string; knowledge: number; todos: number };
};

const addDay = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });

export async function readDashboard(db: SupabaseClient, brand: Brand, userId: string): Promise<Dashboard> {
  const { readCapacity } = await import("@/lib/campaigns/calendar");
  const { capacity, today } = await readCapacity(db, brand);
  const month = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const lastMonthStart = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  const nextMonthStart = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const weekEnd = addDay(today, 6);
  const from = monthStart < today ? monthStart : today;
  const to = addDay(nextMonthStart, -1) > weekEnd ? addDay(nextMonthStart, -1) : weekEnd;
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const dayStart = `${today}T00:00:00Z`;
  const fields = "id, title, status, format, proposed_date, video_asset_id, render_status, slide_asset_ids, slides_status, pillar_id, campaign_id";

  const [postsR, undatedR, publishedR, campaignsR, pillarsR, alertsR, failedR, writersR, aiR, assetsR, providersR] = await Promise.all([
    db.from("content_items").select(fields).eq("brand_id", brand.id).gte("proposed_date", from).lte("proposed_date", to).neq("status", "rejected").limit(3000),
    db.from("content_items").select(fields).eq("brand_id", brand.id).is("proposed_date", null).eq("status", "approved").limit(300),
    db.from("publish_jobs").select("content_id, platform, status, published_at, updated_at, external_post_id, post_url").eq("brand_id", brand.id).eq("status", "published").gte("updated_at", `${lastMonthStart}T00:00:00Z`).limit(3000),
    db.from("campaigns").select("id, name, status, starts_on, ends_on, target_count, color").eq("brand_id", brand.id).limit(200),
    db.from("content_pillars").select("id, name, parent_id, target_share, status").eq("brand_id", brand.id),
    db.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).is("read_at", null).or(ALERT_FILTER),
    db.from("content_items").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("render_status", "failed").gte("updated_at", weekAgo),
    db.from("content_items").select("written_by, quality_summary").eq("brand_id", brand.id).gte("created_at", monthAgo).not("status", "in", "(draft,rejected)").limit(2000),
    db.from("ai_calls").select("status, cost_usd").eq("brand_id", brand.id).gte("created_at", dayStart).limit(5000),
    db.from("media_assets").select("id, created_at").eq("brand_id", brand.id).eq("kind", "video").gte("created_at", weekAgo).limit(1000),
    db.from("ai_providers").select("id, name"),
  ]);
  const posts = (postsR.data ?? []) as PostRow[];
  const undated = (undatedR.data ?? []) as PostRow[];

  // Channel jobs of the approved posts, for their stage (scheduled, published…).
  const approvedIds = [...posts, ...undated].filter((p) => p.status === "approved" || p.status === "published").map((p) => p.id);
  const jobsOf = new Map<string, { status: string }[]>();
  for (let i = 0; i < approvedIds.length; i += 300) {
    const { data } = await db.from("publish_jobs").select("content_id, status").in("content_id", approvedIds.slice(i, i + 300));
    for (const j of (data ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  }
  const stageOf = (p: PostRow) => postStage(p, p.status === "approved" || p.status === "published" ? (jobsOf.get(p.id) ?? []) : undefined);

  // Who writes: ChatGPT campaigns (or the whole brand) wait for a script.
  const [{ readCampaignWriting }, { readWritingMode }] = await Promise.all([import("@/lib/campaigns/writing"), import("@/lib/content/batch")]);
  const [campaignWriting, writingMode] = await Promise.all([readCampaignWriting(db, brand.id), readWritingMode(db, brand.id)]);
  const chatFor = (p: PostRow) => writingMode.mode === "batch" || (p.campaign_id ? campaignWriting.get(p.campaign_id) === "chat" : false);

  // 1 and 2. The next 7 days: posting times filled and empty, posts by stage.
  const days: DayStrip[] = [];
  let filled = 0;
  let available = 0;
  for (let i = 0; i < 7; i += 1) {
    const date = addDay(today, i);
    const on = posts.filter((p) => p.proposed_date === date);
    const cap = capacity(date);
    available += cap;
    filled += Math.min(cap, on.length);
    days.push({ date, label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : dayLabel(date), capacity: cap, posts: on.map((p) => ({ id: p.id, title: p.title, stage: stageOf(p) })) });
  }
  const reserveReady = undated.filter((p) => stageOf(p) === "reserve").length;

  // Published: each post counted once, in the month it first went out.
  const firstOut = new Map<string, string>();
  const jobsByPost = new Map<string, JobRow[]>();
  for (const j of (publishedR.data ?? []) as JobRow[]) {
    const at = j.published_at ?? j.updated_at ?? "";
    if (!at) continue;
    if (!firstOut.has(j.content_id) || at < (firstOut.get(j.content_id) as string)) firstOut.set(j.content_id, at);
    jobsByPost.set(j.content_id, [...(jobsByPost.get(j.content_id) ?? []), j]);
  }
  let thisMonth = 0;
  let lastMonth = 0;
  for (const at of firstOut.values()) {
    if (at >= `${monthStart}T00:00:00Z`) thisMonth += 1;
    else if (at >= `${lastMonthStart}T00:00:00Z`) lastMonth += 1;
  }

  // 3. This month's pipeline.
  const monthPosts = posts.filter((p) => (p.proposed_date ?? "") >= monthStart && (p.proposed_date ?? "") < nextMonthStart);
  const pipelineChat = monthPosts.map((p) => ({ stage: stageOf(p), chat: chatFor(p) }));
  const chatStages = countStages(pipelineChat.filter((x) => x.chat).map((x) => x.stage), true);
  const appStages = countStages(pipelineChat.filter((x) => !x.chat).map((x) => x.stage), false);
  const pipeline = appStages.counts.map((c, i) => ({ ...c, count: c.count + chatStages.counts[i].count }));

  // 4. Running campaigns, with their posts at each point.
  type CampaignRow = { id: string; name: string; status: string; starts_on: string | null; ends_on: string | null; target_count: number | null; color: string | null };
  const running = ((campaignsR.data ?? []) as CampaignRow[]).filter((c) => campaignTiming(c, today) === "running").sort((a, b) => (a.ends_on ?? "9999").localeCompare(b.ends_on ?? "9999")).slice(0, 6);
  const campaignPosts = new Map<string, Stage[]>();
  if (running.length) {
    const { data } = await db.from("content_items").select(fields).in("campaign_id", running.map((c) => c.id)).neq("status", "rejected").limit(2000);
    const rows = (data ?? []) as PostRow[];
    const missing = rows.filter((p) => (p.status === "approved" || p.status === "published") && !jobsOf.has(p.id)).map((p) => p.id);
    for (let i = 0; i < missing.length; i += 300) {
      const { data: jobs } = await db.from("publish_jobs").select("content_id, status").in("content_id", missing.slice(i, i + 300));
      for (const j of (jobs ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
    }
    for (const p of rows) campaignPosts.set(p.campaign_id as string, [...(campaignPosts.get(p.campaign_id as string) ?? []), stageOf(p)]);
  }
  const campaigns = running.map((c) => {
    const chat = writingMode.mode === "batch" || campaignWriting.get(c.id) === "chat";
    const { total, published, counts } = countStages(campaignPosts.get(c.id) ?? [], chat);
    const needsYou = counts.filter((x) => x.key === "needs_script" || x.key === "awaiting" || x.key === "needs_revision" || x.key === "ready").reduce((n, x) => n + x.count, 0);
    return { id: c.id, name: c.name, color: c.color, timing: timingText(c, today), total, published, target: c.target_count, counts, needsYou };
  });

  // 5. Content mix this month: actual share per main pillar against its target.
  type PillarRow = { id: string; name: string; parent_id: string | null; target_share: number | null; status: string };
  const pillars = (pillarsR.data ?? []) as PillarRow[];
  const mains = pillars.filter((p) => !p.parent_id && p.status === "approved");
  const topOf = (id: string | null) => {
    const p = pillars.find((x) => x.id === id);
    return p ? (p.parent_id ?? p.id) : null;
  };
  const mixTotal = monthPosts.length;
  const mix = mains.map((p) => ({ id: p.id, name: p.name, target: Number(p.target_share ?? 0), actual: mixTotal ? Math.round((monthPosts.filter((x) => topOf(x.pillar_id) === p.id).length / mixTotal) * 100) : 0 }));

  // 6. Production health.
  const madeAssets = (assetsR.data ?? []) as { id: string; created_at: string }[];
  let videosMade = 0;
  let avgHours: number | null = null;
  if (madeAssets.length) {
    const { data: made } = await db.from("content_items").select("video_asset_id, approved_at").eq("brand_id", brand.id).in("video_asset_id", madeAssets.map((a) => a.id));
    const rows = (made ?? []) as { video_asset_id: string; approved_at: string | null }[];
    videosMade = rows.length;
    const madeAt = new Map(madeAssets.map((a) => [a.id, a.created_at]));
    const waits = rows
      .map((r) => (r.approved_at ? (Date.parse(madeAt.get(r.video_asset_id) ?? "") - Date.parse(r.approved_at)) / 3_600_000 : NaN))
      .filter((h) => Number.isFinite(h) && h >= 0 && h < 24 * 14);
    avgHours = waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10 : null;
  }
  const writerCount = new Map<string, number>();
  for (const w of (writersR.data ?? []) as { written_by: string | null; quality_summary: string | null }[]) {
    const s = w.quality_summary ?? "";
    const label = s.startsWith("Written with ChatGPT") ? "You, with ChatGPT" : s.startsWith("Written by the open model") ? "GitHub worker" : w.written_by === "library" || w.written_by === "reading_list" ? "Evergreen library" : w.written_by === "owner" ? "You, by hand" : "The app's AI";
    writerCount.set(label, (writerCount.get(label) ?? 0) + 1);
  }
  const calls = (aiR.data ?? []) as { status: string; cost_usd: number | null }[];
  let resting: string[] = [];
  let restingModels = 0;
  try {
    const { readRests } = await import("@/lib/ai/gateway");
    const rests = await readRests(db, userId);
    const names = new Map(((providersR.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
    resting = [...rests.providers.keys()].map((id) => names.get(id) ?? "A provider");
    restingModels = rests.models.size;
  } catch {
    resting = [];
  }

  // 7. Recently published: the last five posts, with a link per channel.
  const { postLinks } = await import("@/lib/social/core");
  const recentIds = [...firstOut.entries()].sort((a, b) => b[1].localeCompare(a[1])).slice(0, 5).map(([id]) => id);
  const { data: recentRows } = recentIds.length ? await db.from("content_items").select("id, title").in("id", recentIds) : { data: [] };
  const titleOf = new Map(((recentRows ?? []) as { id: string; title: string }[]).map((r) => [r.id, r.title]));
  const latestOut = (id: string) => (jobsByPost.get(id) ?? []).map((j) => j.published_at ?? j.updated_at ?? "").sort().pop() ?? "";
  const recent = recentIds.map((id) => ({
    id,
    title: titleOf.get(id) ?? "Post",
    at: latestOut(id),
    channels: (jobsByPost.get(id) ?? []).map((j) => {
      const link = postLinks(j.platform, j.external_post_id, j.post_url)[0];
      return { platform: j.platform, url: link?.url ?? null, label: link?.label ?? j.platform };
    }),
  }));

  // 8. Brand setup, folded.
  const [{ loadDiscovery }, { readOwnerTodos }, { needsMeCount }] = await Promise.all([import("@/lib/discovery"), import("@/lib/owner-todos"), import("@/lib/needs-me")]);
  const [{ stages }, docsR, knowledgeR, todos, needsYou] = await Promise.all([
    // A part that cannot be read (for example without a signed-in member) shows as empty.
    loadDiscovery(brand.id).catch(() => ({ stages: [] as { answered: number; total: number }[] })),
    db.from("brand_documents").select("version, status").eq("brand_id", brand.id).eq("kind", "constitution"),
    db.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id),
    brand.role === "owner" ? readOwnerTodos(db, brand.id).catch(() => []) : Promise.resolve([]),
    needsMeCount(db, { id: brand.id, role: brand.role, timezone: brand.timezone }).catch(() => 0),
  ]);
  const docs = (docsR.data ?? []) as { version: number; status: string }[];
  const approvedDoc = docs.find((d) => d.status === "approved");
  const pendingDoc = docs.find((d) => d.status === "draft" || d.status === "proposed");

  return {
    today,
    needsYou,
    alerts: alertsR.count ?? 0,
    week: { filled, available, empty: Math.max(0, available - filled) },
    published: { thisMonth, lastMonth },
    days,
    reserveReady,
    pipeline,
    pipelineTotal: appStages.total + chatStages.total,
    campaigns,
    mix,
    mixTotal,
    production: {
      videosMade,
      videosFailed: failedR.count ?? 0,
      avgHours,
      writers: [...writerCount].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
      aiCalls: calls.length,
      aiFailed: calls.filter((c) => c.status === "error" || c.status === "rate_limited").length,
      aiCost: Math.round(calls.reduce((n, c) => n + Number(c.cost_usd ?? 0), 0) * 100) / 100,
      resting,
      restingModels,
    },
    recent,
    setup: {
      discovery: { answered: stages.reduce((n, s) => n + s.answered, 0), total: stages.reduce((n, s) => n + s.total, 0) },
      constitution: approvedDoc ? `Version ${approvedDoc.version} active` : pendingDoc ? "Proposed, awaiting approval" : "Not started",
      knowledge: knowledgeR.count ?? 0,
      todos: (todos as { state: string }[]).filter((t) => t.state === "todo").length,
    },
  };
}
