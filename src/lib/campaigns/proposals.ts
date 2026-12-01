import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runAgent } from "@/lib/ai/gateway";
import { extractJson } from "@/lib/content/quality";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildStrategyPrompt, nextMonthWindow, parseIdeas, parseProposals, type GeneratedIdea, type Proposal, type StrategyContext } from "./strategy";
import { parseTechTopics, TECH_NEWS_TOPICS, TECH_SOURCE_PREFIX, TECH_TOPICS_ACTION, techTopicsFor } from "./tech-track";
import { festivalWindow, parseSeasonalSetting, SEASONAL_ACTION, seasonalRule } from "./seasonal";
import { googleNewsFeedUrl } from "@/lib/research/feed";
import { isTechnical } from "@/lib/media/visual-plan";

const SIX_MONTHS_MS = 183 * 86_400_000;

// Gathers everything the strategist should weigh: the approved constitution,
// pillars, recent research, what has already been posted or planned, existing
// campaigns, and the owner's media library.
export async function gatherContext(admin: SupabaseClient, brandId: string, campaignId?: string, opts: { historyLimit?: number } = {}): Promise<StrategyContext> {
  const today = new Date().toISOString().slice(0, 10);
  const sixMonthsAgo = new Date(Date.now() - SIX_MONTHS_MS).toISOString();

  const [brandR, docR, pillarsR, researchR, historyR, campaignsR, mediaR] = await Promise.all([
    admin.from("brands").select("name").eq("id", brandId).single(),
    admin.from("brand_documents").select("content").eq("brand_id", brandId).eq("kind", "constitution").eq("status", "approved").maybeSingle(),
    admin.from("content_pillars").select("id, name, target_share, parent_id").eq("brand_id", brandId).eq("status", "approved"),
    admin
      .from("research_items")
      .select("title, published_at, research_sources(name)")
      .eq("brand_id", brandId)
      .eq("dismissed", false)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(30),
    admin
      .from("content_items")
      .select("title, status, proposed_date, pillar_id, campaign_id")
      .eq("brand_id", brandId)
      .gte("created_at", sixMonthsAgo)
      .order("created_at", { ascending: false })
      .limit(opts.historyLimit ?? 80),
    admin.from("campaigns").select("id, name, status, starts_on, ends_on").eq("brand_id", brandId).order("created_at", { ascending: false }).limit(30),
    admin.from("media_assets").select("id, kind, title, description, tags").eq("brand_id", brandId).order("created_at", { ascending: false }).limit(120),
  ]);

  const pillars = (pillarsR.data ?? []) as { id: string; name: string; target_share: number; parent_id: string | null }[];
  const pillarName = (id: string | null) => pillars.find((p) => p.id === id)?.name ?? null;
  const campaigns = (campaignsR.data ?? []) as { id: string; name: string; status: string; starts_on: string | null; ends_on: string | null }[];
  const campaignName = (id: string | null) => campaigns.find((c) => c.id === id)?.name ?? null;

  const sections = (docR.data?.content as { sections?: { title: string; body: string }[] } | undefined)?.sections ?? [];
  const constitutionSummary = sections.map((s) => `${s.title}: ${s.body.slice(0, 240)}`).join("\n");

  // The technical track: its news sources exist, the latest technical news,
  // and the starting topics for the month being planned.
  await ensureTechSources(admin, brandId);
  const techSince = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const { data: techItems } = await admin
    .from("research_items")
    .select("title, published_at, research_sources!inner(name)")
    .eq("brand_id", brandId)
    .eq("dismissed", false)
    .like("research_sources.name", `${TECH_SOURCE_PREFIX}%`)
    .gte("published_at", techSince)
    .order("published_at", { ascending: false })
    .limit(25);
  const techResearch = ((techItems ?? []) as { title: string; published_at: string | null }[]).map((i) => `${i.title}${i.published_at ? ` (${i.published_at.slice(0, 10)})` : ""}`);
  const { data: techRow } = await admin.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", TECH_TOPICS_ACTION).order("id", { ascending: false }).limit(1);
  const techTopics = techTopicsFor(nextMonthWindow(today).start.slice(0, 7), parseTechTopics((techRow?.[0] as { details?: unknown } | undefined)?.details ?? null));

  // The owner's standing rule: festivals, holidays and seasons coming up.
  const { data: seasonalRow } = await admin.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", SEASONAL_ACTION).order("id", { ascending: false }).limit(1);
  let seasonal = "";
  if (parseSeasonalSetting((seasonalRow?.[0] as { details?: unknown } | undefined)?.details ?? null).enabled) {
    const { liveEvents } = await import("./seasonal-server");
    // The festivals of the month being planned (next month), and the first
    // days after it, whose lead-up posts fall in the plan.
    const plan = nextMonthWindow(today);
    const window = festivalWindow(plan.start, plan.end);
    const { events } = await liveEvents(admin, brandId, window.from, window.days).catch(() => ({ events: undefined }));
    seasonal = seasonalRule(window.from, window.days, events, { from: plan.start, to: plan.end });
  }

  // Concept explainers for a brand that teaches technology: the next few
  // concepts no post has covered yet.
  let explainers = "";
  if (pillars.some((p) => isTechnical(p.name, ""))) {
    const { data: allTitles } = await admin.from("content_items").select("title").eq("brand_id", brandId).neq("status", "rejected").limit(3000);
    const { explainerRule, explainersFor } = await import("./explainers");
    explainers = explainerRule(explainersFor(nextMonthWindow(today).start.slice(0, 7), ((allTitles ?? []) as { title: string }[]).map((r) => r.title)));
  }

  // Recurring series: their next episodes for next month (series.ts), and
  // what the published posts' results say this audience watches.
  const { SERIES, seriesPlanRule } = await import("@/lib/content/series");
  const { data: episodeRows } = await admin.from("content_items").select("title").eq("brand_id", brandId).neq("status", "rejected").or(SERIES.map((s) => `title.ilike.${s.name.replace(/[,()]/g, "")} #*`).join(",")).limit(500);
  const series = seriesPlanRule({ titles: ((episodeRows ?? []) as { title: string }[]).map((r) => r.title), days: 30, pillars: pillars.map((p) => p.name) });
  const { resultsBriefFor } = await import("@/lib/social/results");
  const results = await resultsBriefFor(admin, brandId);

  const ctx: StrategyContext = {
    explainers,
    series,
    results,
    brandName: brandR.data?.name ?? "Brand",
    today,
    seasonal,
    techTopics,
    techResearch,
    constitutionSummary,
    pillars: pillars.map((p) => ({
      id: p.id,
      name: p.name,
      share: Number(p.target_share),
      parentName: p.parent_id ? pillars.find((x) => x.id === p.parent_id)?.name ?? null : null,
    })),
    research: ((researchR.data ?? []) as { title: string; published_at: string | null; research_sources: { name: string } | { name: string }[] | null }[]).map((r) => ({
      title: r.title,
      source: (Array.isArray(r.research_sources) ? r.research_sources[0]?.name : r.research_sources?.name) ?? "source",
      publishedAt: r.published_at,
    })),
    history: ((historyR.data ?? []) as { title: string; status: string; proposed_date: string | null; pillar_id: string | null; campaign_id: string | null }[]).map((h) => ({
      title: h.title,
      status: h.status,
      date: h.proposed_date,
      pillar: pillarName(h.pillar_id),
      campaign: campaignName(h.campaign_id),
    })),
    campaigns: campaigns.map((c) => ({ name: c.name, status: c.status, startsOn: c.starts_on, endsOn: c.ends_on })),
    media: ((mediaR.data ?? []) as { id: string; kind: string; title: string; description: string | null; tags: string[] | null }[]).map((m) => ({
      id: m.id,
      kind: m.kind,
      title: m.title,
      description: m.description,
      tags: m.tags ?? [],
    })),
  };

  if (campaignId) {
    const campaign = campaigns.find((c) => c.id === campaignId);
    const { data: full } = await admin.from("campaigns").select("name, brief, objective").eq("id", campaignId).maybeSingle();
    const { data: sources } = await admin.from("research_sources").select("id").eq("campaign_id", campaignId);
    const sourceIds = (sources ?? []).map((s) => s.id);
    let research: string[] = [];
    if (sourceIds.length > 0) {
      const { data: items } = await admin.from("research_items").select("title").in("source_id", sourceIds).eq("dismissed", false).limit(30);
      research = (items ?? []).map((i) => i.title);
    }
    const { data: attached } = await admin.from("campaign_assets").select("asset_id").eq("campaign_id", campaignId);
    ctx.focus = {
      name: campaign?.name ?? full?.name ?? "Campaign",
      brief: full?.brief ?? null,
      objective: full?.objective ?? null,
      research,
      mediaIds: (attached ?? []).map((a) => a.asset_id),
    };
  }
  return ctx;
}

export type AiResult = { ok: true; count: number } | { ok: false; error: string };

async function notifyOwner(admin: SupabaseClient, brandId: string, title: string, body: string) {
  await admin.from("notifications").insert({ brand_id: brandId, type: "campaign", severity: "info", title, body, link: "/campaigns" });
}

// Asks the strategist for new campaign suggestions. They are stored as proposals
// for the owner to accept or reject; nothing is created until then.
export async function requestProposals(brandId: string, ownerId: string, direction?: string): Promise<AiResult> {
  const admin = createAdminClient();
  const ctx = await gatherContext(admin, brandId);
  if (direction) ctx.direction = direction;
  const result = await runAgent({
    brandId,
    ownerId,
    agentKey: "campaign_strategist",
    task: "propose_campaigns",
    // Runs in the background, so it may take longer than work the owner waits on.
    budgetMs: 240_000,
    input: buildStrategyPrompt(ctx, "propose"),
    maxTokens: 3000,
  });
  if (!result.ok) {
    await notifyOwner(admin, brandId, "Campaign suggestions could not be made", result.detail);
    return { ok: false, error: result.detail };
  }
  const proposals = parseProposals(result.text, ctx, extractJson);
  if (proposals.length === 0) {
    await notifyOwner(admin, brandId, "No usable campaign suggestions this time", "The strategist's reply did not contain valid suggestions. It will try again next month.");
    return { ok: false, error: "The strategist's reply did not contain valid suggestions." };
  }
  const { error } = await admin.from("campaign_proposals").insert(proposals.map((p) => ({ brand_id: brandId, status: "proposed", payload: p })));
  if (error) return { ok: false, error: error.message };
  await notifyOwner(admin, brandId, `${proposals.length} campaign suggestion${proposals.length === 1 ? "" : "s"} ready`, "Review them on the Campaigns page.");
  return { ok: true, count: proposals.length };
}

// Fills a campaign the owner created: generates its ideas from the brief,
// its research and its media.
export async function requestIdeas(brandId: string, ownerId: string, campaignId: string): Promise<AiResult> {
  const admin = createAdminClient();
  const ctx = await gatherContext(admin, brandId, campaignId);
  const result = await runAgent({
    brandId,
    ownerId,
    agentKey: "campaign_strategist",
    task: "generate_ideas",
    // Runs in the background, so it may take longer than work the owner waits on.
    budgetMs: 240_000,
    input: buildStrategyPrompt(ctx, "ideas"),
    maxTokens: 2000,
  });
  if (!result.ok) return { ok: false, error: result.detail };
  const ideas: GeneratedIdea[] = parseIdeas(result.text, ctx, extractJson);
  if (ideas.length === 0) return { ok: false, error: "The strategist's reply did not contain usable ideas." };
  const { error } = await admin.from("ideas").insert(
    ideas.map((i) => ({ brand_id: brandId, campaign_id: campaignId, pillar_id: i.pillarId, title: i.title, angle: i.angle, origin: "agent", status: "new" })),
  );
  if (error) return { ok: false, error: error.message };
  return { ok: true, count: ideas.length };
}

export type { Proposal };

// Makes sure the brand follows the technical news (one news search per
// topic, filed under its AI pillar). Ones the owner removed are added back
// only if none remain; paused ones stay paused.
export async function ensureTechSources(admin: SupabaseClient, brandId: string): Promise<number> {
  const { data: existing } = await admin.from("research_sources").select("name, url").eq("brand_id", brandId).like("name", `${TECH_SOURCE_PREFIX}%`);
  if ((existing ?? []).length > 0) return 0;
  const { data: pillars } = await admin.from("content_pillars").select("id, name").eq("brand_id", brandId).eq("status", "approved");
  const pillar = ((pillars ?? []) as { id: string; name: string }[]).find((p) => /\b(ai|agent|automation|tech)/i.test(p.name));
  const rows = TECH_NEWS_TOPICS.map((topic) => ({ brand_id: brandId, pillar_id: pillar?.id ?? null, name: `${TECH_SOURCE_PREFIX}${topic}`, url: googleNewsFeedUrl(topic, "IN") }));
  const { data } = await admin.from("research_sources").upsert(rows, { onConflict: "brand_id,url", ignoreDuplicates: true }).select("id");
  return (data ?? []).length;
}
