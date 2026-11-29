import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { approveContent, planMonthAction } from "@/app/content-actions";
import { InPlaceBulkBar } from "@/components/in-place-bulk-bar";
import { GroupIntoCampaign } from "@/components/group-into-campaign";
import { PostPreview } from "@/components/post-preview";
import { PostNoteFields, PostRowActions } from "@/components/post-row-actions";
import { ListNavScope } from "@/components/detail-nav";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { CampaignFilter } from "@/components/campaign-filter";
import { postsAwaitingAnswers } from "@/lib/content/owner-questions";
import { Flash } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL, WRITTEN_BY_SHORT } from "@/lib/content/labels";
import { calendarOrder, postStage, STAGE_DOT, STAGE_LABEL, STAGE_ORDER, STAGE_TONE, type Stage } from "@/lib/content/stage";
import { isSocialPlatform, PLATFORM_LABEL, postLinks, publishedAt, publishSummary, type PublishJobView } from "@/lib/social/core";
import { dateInZone, monthInZone, parseSchedule, zoneLabel } from "@/lib/content/posting-schedule";
import { AgendaPanel } from "@/components/agenda-panel";
import { CalendarDnd, DragPost, DropDay } from "@/components/calendar-dnd";
import { columnReady, tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { campaignColor, type Campaign } from "@/lib/campaigns/types";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Posts" };
export const maxDuration = 300;

type Item = {
  id: string;
  title: string;
  status: string;
  format: string;
  pillar_id: string | null;
  campaign_id: string | null;
  proposed_date: string | null;
  quality_score: number | null;
  quality_blocked: boolean;
  written_by?: string | null;
  video_asset_id?: string | null;
  render_status?: string | null;
  slide_asset_ids?: string[] | null;
  slides_status?: string | null;
  created_at?: string;
};

const SELECT = "id, title, status, format, pillar_id, campaign_id, proposed_date, quality_score, quality_blocked, video_asset_id, render_status, slide_asset_ids, slides_status, created_at";

function shift(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The audience's time zone, from the posting schedule (or the brand's own).
async function brandSchedule(supabase: Awaited<ReturnType<typeof createClient>>, brandId: string, timezone: string) {
  const { data } = await supabase.from("brands").select("posting_schedule").eq("id", brandId).maybeSingle();
  return parseSchedule((data as { posting_schedule?: unknown } | null)?.posting_schedule ?? null, timezone);
}

export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string; month?: string; view?: string; campaign?: string; page?: string; wp?: string; pp?: string; up?: string; stage?: string; day?: string }>;
}) {
  const params = await searchParams;
  const pageParams = params as Record<string, string | undefined>;
  const now = new Date();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month ?? "")
    ? params.month!
    : `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const view = params.view === "list" ? "list" : params.view === "published" ? "published" : "calendar";
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const brand = await getActiveBrand();
  const supabase = await createClient();
  // Reads that depend on nothing else on this page start now and run while
  // the month's posts are read (each is a database round trip).
  const agendaP = import("@/lib/content/agenda").then(({ readAgenda }) => readAgenda(supabase, brand));
  const writingP = Promise.all([import("@/lib/campaigns/writing"), import("@/lib/content/batch")]).then(([w, b]) => Promise.all([w.readCampaignWriting(supabase, brand.id), b.readWritingMode(supabase, brand.id)]));
  // Posts in the next 30 days still without a script: what the "Write with
  // ChatGPT" tab would list. The tab shows only when there is something.
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const unwrittenP = Promise.resolve(supabase.from("content_items").select("id, script").eq("brand_id", brand.id).eq("status", "draft").or(`proposed_date.is.null,and(proposed_date.gte.${new Date().toISOString().slice(0, 10)},proposed_date.lte.${soon})`).limit(500));
  // Rejected posts: closed ones are left off the calendar and the lists; the
  // ones still to review are counted on the Rejected tab.
  const rejectedP = import("@/lib/content/closed").then(({ rejectedSummary }) => rejectedSummary(supabase, brand.id)).catch(() => ({ toReview: 0, closed: new Set<string>() }));
  // Awaited below; a failure here must not go unnoticed before then.
  for (const p of [agendaP, writingP, unwrittenP]) p.catch(() => undefined);

  // "How it was written" arrives with migration 0022; include it only once it
  // exists. These checks, the time zone and the publishing table are read together.
  const [hasCampaigns, writtenBy, schedule, publishReady] = await Promise.all([
    tableReady(supabase, "campaigns"),
    columnReady(supabase, "content_items", "written_by"),
    brandSchedule(supabase, brand.id, brand.timezone),
    tableReady(supabase, "publish_jobs"),
  ]);
  const select: string = writtenBy ? `${SELECT}, written_by` : SELECT;
  const [monthR, undatedR, pillarsR, campaignsR] = await Promise.all([
    supabase.from("content_items").select(select).eq("brand_id", brand.id).gte("proposed_date", `${month}-01`).lte("proposed_date", `${month}-${lastDay}`).order("proposed_date"),
    supabase.from("content_items").select(select).eq("brand_id", brand.id).is("proposed_date", null).order("created_at", { ascending: false }).limit(300),
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
    hasCampaigns
      ? supabase.from("campaigns").select("id, name, color, status, brand_id, brief, objective, pillar_id, starts_on, ends_on, target_count, created_at").eq("brand_id", brand.id).order("created_at")
      : Promise.resolve({ data: [], error: null }),
  ]);
  const failed = monthR.error ?? undatedR.error ?? pillarsR.error ?? campaignsR.error;
  if (failed) throw new Error(failed.message);
  const rejected = await rejectedP;

  const campaigns = (campaignsR.data ?? []) as Campaign[];
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  const selectedCampaign = params.campaign && campaignById.has(params.campaign) ? params.campaign : null;
  // "?campaign=none": only posts outside any campaign (single posts).
  const noCampaign = params.campaign === "none";
  const keep = (i: Item) => !rejected.closed.has(i.id) && (noCampaign ? !i.campaign_id : !selectedCampaign || i.campaign_id === selectedCampaign);
  // How many of this month's posts each campaign has, for the campaign picker.
  const monthCounts = new Map<string, number>();
  for (const row of (monthR.data ?? []) as unknown as Item[]) if (row.campaign_id && row.status !== "rejected") monthCounts.set(row.campaign_id, (monthCounts.get(row.campaign_id) ?? 0) + 1);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(lastDay).padStart(2, "0")}`;
  const campaignOptions = campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    color: campaignColor(c),
    count: monthCounts.get(c.id) ?? 0,
    // Running this month: its dates overlap the month (no dates counts as running).
    current: (!c.starts_on || c.starts_on <= monthEnd) && (!c.ends_on || c.ends_on >= monthStart),
  }));

  // The column list is built at run time, so the rows are typed here by hand.
  let items = (monthR.data ?? []) as unknown as Item[];
  let undated = (undatedR.data ?? []) as unknown as Item[];
  items = items.filter(keep);
  undated = undated.filter(keep);
  // Where each listed post has gone: one badge per post, e.g. "On 2 of 3 channels".
  const channelsOf = new Map<string, PublishJobView[]>();
  const listedIds = [...items, ...undated].filter((i) => i.status === "approved" || i.status === "published").map((i) => i.id);
  // The channels each post went to, the posts waiting for the owner's answers,
  // and which published videos are in the TeraBox archive: read together.
  const pendingIds = [...items, ...undated].filter((i) => i.status !== "approved" && i.status !== "published").map((i) => i.id);
  const publishedVideos = [...items, ...undated].filter((i) => i.status === "published" && i.video_asset_id).map((i) => i.video_asset_id as string);
  const [jobRows, awaitingAnswers, taggedR] = await Promise.all([
    listedIds.length > 0 && publishReady
      ? (async () => {
          const full = await supabase.from("publish_jobs").select("content_id, platform, status, published_at, updated_at, scheduled_at").in("content_id", listedIds);
          return full.error ? (await supabase.from("publish_jobs").select("content_id, platform, status, updated_at").in("content_id", listedIds)).data : full.data;
        })()
      : Promise.resolve([]),
    postsAwaitingAnswers(supabase, brand.id, pendingIds),
    publishedVideos.length > 0 ? Promise.resolve(supabase.from("media_assets").select("id").in("id", publishedVideos).contains("tags", ["archived"])) : Promise.resolve({ data: [] as { id: string }[] }),
  ]);
  for (const job of (jobRows ?? []) as (PublishJobView & { content_id: string })[]) channelsOf.set(job.content_id, [...(channelsOf.get(job.content_id) ?? []), job]);
  // A post that went out without a date is shown on the day it first went
  // out, in that month, rather than under "Without a date".
  const zone = schedule.timezone;
  const wentOutOn = (id: string): string | null => {
    const first = (channelsOf.get(id) ?? []).map(publishedAt).filter((t): t is string => Boolean(t)).sort()[0];
    return first ? dateInZone(new Date(first), zone) : null;
  };
  const datedByPublishing = undated.flatMap((item) => {
    const day = wentOutOn(item.id);
    return day ? [{ ...item, proposed_date: day }] : [];
  });
  undated = undated.filter((item) => !wentOutOn(item.id));
  items = [...items, ...datedByPublishing.filter((item) => item.proposed_date.startsWith(`${month}-`))].sort((a, b) => (a.proposed_date ?? "").localeCompare(b.proposed_date ?? ""));
  // When each dated post goes out: published, scheduled, or the posting time
  // planned for it on its day (see post-time.ts).
  const { dayTimes, timeText } = await import("@/lib/content/post-time");
  const timeOf = new Map<string, import("@/lib/content/post-time").PostTime>();
  {
    const days = new Map<string, Item[]>();
    for (const i of items) if (i.proposed_date) days.set(i.proposed_date, [...(days.get(i.proposed_date) ?? []), i]);
    for (const [date, list] of days) for (const [id, t] of dayTimes(date, list.map((i) => ({ id: i.id, createdAt: i.created_at })), channelsOf, schedule)) timeOf.set(id, t);
  }
  const timeLabel = (id: string) => timeText(timeOf.get(id), zone);
  // Published posts whose video now lives in the TeraBox archive.
  const archivedVideos = new Set<string>(((taggedR.data ?? []) as { id: string }[]).map((r) => r.id));
  const archiveBadge = (item: Item) => (item.video_asset_id && archivedVideos.has(item.video_asset_id) ? <span className="badge whitespace-nowrap">In TeraBox archive</span> : null);
  const channelBadge = (id: string) => {
    const jobs = channelsOf.get(id);
    if (!jobs) return null;
    const summary = publishSummary(jobs);
    if (summary.total === 0) return null;
    const names = jobs.filter((j) => j.status === "published").map((j) => (isSocialPlatform(j.platform) ? PLATFORM_LABEL[j.platform] : j.platform)).join(", ");
    const failed = jobs.some((j) => j.status === "failed");
    return (
      <span className={`badge whitespace-nowrap ${failed ? "border-danger text-danger" : summary.tone === "all" ? "border-ok text-ok" : ""}`} title={names ? `${summary.text} (${names})` : summary.text}>
        {summary.tone === "none" ? (failed ? "Publishing failed" : `Scheduled on ${summary.total} channel${summary.total === 1 ? "" : "s"}`) : `${summary.published} of ${summary.total} channels`}
      </span>
    );
  };
  const pillars = (pillarsR.data ?? []) as Pillar[];
  const top = pillars.filter((p) => !p.parent_id && p.status === "approved");
  const topOf = (id: string | null) => {
    const pillar = pillars.find((p) => p.id === id);
    return pillar ? (pillar.parent_id ?? pillar.id) : null;
  };
  const pillarName = (id: string | null) => pillars.find((p) => p.id === id)?.name ?? "No pillar";
  const counted = items.filter((i) => i.status !== "rejected");
  // Waiting for approval, in the order they go out (date, then time; no date last).
  const awaiting = [...items, ...undated].filter((i) => i.status === "ready_for_approval").sort((a, b) => (a.proposed_date ?? "9999").localeCompare(b.proposed_date ?? "9999") || (timeOf.get(a.id)?.at ?? "9999").localeCompare(timeOf.get(b.id)?.at ?? "9999"));
  const editable = canEdit(brand.role);
  const monthLabel = new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString("en-SG", { month: "long", year: "numeric", timeZone: "UTC" });
  const qs = (over: Record<string, string>) => {
    const sp = new URLSearchParams({ month, view, ...(selectedCampaign ? { campaign: selectedCampaign } : noCampaign ? { campaign: "none" } : {}), ...over });
    return `/content?${sp.toString()}`;
  };
  const campaignBorder = (i: Item) => (i.campaign_id && campaignById.has(i.campaign_id) ? { borderLeft: `3px solid ${campaignColor(campaignById.get(i.campaign_id)!)}` } : undefined);

  // Each post's stage in the flow: its status, plus what its video and its
  // channels say (Video being made, Ready to schedule, Scheduled, Reserve).
  const stageOf = (i: Item): Stage => postStage(i, publishReady && (i.status === "approved" || i.status === "published") ? (channelsOf.get(i.id) ?? []) : undefined);
  // The pipeline strip: this month's posts by stage. Posts waiting for
  // approval count whether or not they have a date yet: they are the
  // owner's to act on now.
  // A post not written yet waits for a ChatGPT script when its campaign (or
  // the brand) is written with ChatGPT; otherwise the app's AI writes it.
  const [[campaignWriting, writingMode], { data: unwrittenRows }] = await Promise.all([writingP, unwrittenP]);
  const toWrite = ((unwrittenRows ?? []) as { script: string | null }[]).filter((r) => !(r.script ?? "").trim()).length;
  const byChat = (i: Item) => (i.campaign_id ? campaignWriting.get(i.campaign_id) === "chat" : false) || writingMode.mode === "batch";
  const PIPELINE: { key: string; label: string; match: (i: Item) => boolean; optional?: boolean }[] = [
    { key: "planned", label: "Planned", match: (i) => i.status !== "rejected" },
    { key: "needs_script", label: "Needs a script (ChatGPT)", match: (i) => i.status === "draft" && byChat(i), optional: true },
    { key: "writing", label: "Being written by AI", match: (i) => (i.status === "draft" && !byChat(i)) || i.status === "in_review" },
    { key: "needs_revision", label: "Needs your edits", match: (i) => i.status === "needs_revision", optional: true },
    { key: "ready_for_approval", label: "Awaiting approval", match: (i) => i.status === "ready_for_approval" },
    { key: "building", label: "Video being made", match: (i) => stageOf(i) === "building" },
    { key: "ready_to_schedule", label: "Ready to schedule", match: (i) => stageOf(i) === "ready_to_schedule" },
    { key: "scheduled", label: "Scheduled", match: (i) => stageOf(i) === "scheduled" || stageOf(i) === "publish_failed" },
    { key: "published", label: "Published", match: (i) => stageOf(i) === "published" },
  ];
  // Awaiting approval counts posts without a date too: they are the owner's to act on now.
  const pipelineRows = (key: string) => (key === "ready_for_approval" ? awaiting : items.filter(PIPELINE.find((p) => p.key === key)?.match ?? (() => false)));
  const pipelineCount = (key: string) => pipelineRows(key).length;
  const shownPipeline = PIPELINE.filter((p) => !p.optional || pipelineCount(p.key) > 0);
  // ?stage=<key> (list view): only the posts at that point of the flow.
  const stageKey = view === "list" && params.stage && PIPELINE.some((p) => p.key === params.stage && p.key !== "planned") ? params.stage : null;
  const stageLabel = stageKey ? PIPELINE.find((p) => p.key === stageKey)!.label : null;
  // ?day=YYYY-MM-DD (list view): one day's posts, in the order they go out.
  const dayKey = view === "list" && /^\d{4}-\d{2}-\d{2}$/.test(params.day ?? "") ? params.day! : null;
  const inOrder = (list: Item[]) => [...list].sort((a, b) => (a.proposed_date ?? "9999").localeCompare(b.proposed_date ?? "9999") || (timeOf.get(a.id)?.at ?? "9999").localeCompare(timeOf.get(b.id)?.at ?? "9999"));
  const listItems = inOrder(dayKey ? items.filter((i) => i.proposed_date === dayKey) : stageKey ? pipelineRows(stageKey) : items);
  const onShelf = undated.filter((i) => stageOf(i) === "reserve").length;

  const row = (item: Item, selectable: boolean, from = "") => (
    <li key={item.id} className="card flex flex-wrap items-center gap-3" style={campaignBorder(item)}>
      {selectable && <input type="checkbox" name="ids" value={item.id} aria-label={`Select ${item.title}`} />}
      <div className="min-w-0 flex-1">
        <Link href={`/content/${item.id}${from ? `?from=${from}` : ""}`} className="font-semibold hover:underline">{item.title}</Link>
        <p className="hint mt-1">
          {item.proposed_date ? new Date(`${item.proposed_date}T00:00:00Z`).toLocaleDateString("en-SG", { day: "numeric", month: "short", weekday: "short", timeZone: "UTC" }) : "No date"}
          {item.proposed_date && timeLabel(item.id) ? <span className="font-medium text-text">{` · ${timeLabel(item.id)}`}</span> : null} ·{" "}
          {pillarName(item.pillar_id)} · {FORMAT_LABEL[item.format]}
          {item.campaign_id && campaignById.has(item.campaign_id) ? ` · ${campaignById.get(item.campaign_id)!.name}` : ""}
        </p>
      </div>
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        {item.written_by && WRITTEN_BY_SHORT[item.written_by] && <span className="badge">{WRITTEN_BY_SHORT[item.written_by]}</span>}
        {item.quality_score !== null && <span className="badge">{item.quality_score}/100</span>}
        {item.quality_blocked && !awaitingAnswers.has(item.id) && <span className="badge border-danger text-danger">Blocking issue</span>}
        {awaitingAnswers.has(item.id) && <Link href={`/content/${item.id}${from ? `?from=${from}` : ""}`} className="badge border-warn text-warn">Needs your answers</Link>}
        {channelBadge(item.id)}
        {archiveBadge(item)}
        {!item.campaign_id && <span className="badge whitespace-nowrap" title="Not in a campaign">Single post</span>}
        {item.status === "rejected" ? (
          <Link href="/content/rejected" className={`badge ${STAGE_TONE.rejected ?? ""}`} title="Review it under Posts → Rejected; once closed, it leaves the calendar and lists">
            Rejected · review
          </Link>
        ) : (
          <span className={`badge ${STAGE_TONE[stageOf(item)] ?? ""}`}>{STAGE_LABEL[stageOf(item)]}</span>
        )}
      </span>
      {/* A post waiting for approval gets its own buttons (inside the list's form). */}
      {selectable && isOwner && (item.status === "ready_for_approval" || item.status === "needs_revision") && (
        <div className="basis-full">
          <PostRowActions id={item.id} from={from} approve approveLabel={item.status === "needs_revision" ? "Approve as it is" : "Approve"} rewrite rewriteLabel={item.status === "needs_revision" ? "Let AI fix" : "Rewrite"} reject />
        </div>
      )}
      <PostPreview id={item.id} label="Preview script and video">
        {selectable && isOwner && (item.status === "ready_for_approval" || item.status === "needs_revision") ? <PostNoteFields id={item.id} rewrite reject /> : null}
      </PostPreview>
    </li>
  );
  const isOwner = brand.role === "owner";
  const navItems = (list: Item[]) => list.map((i) => ({ href: `/content/${i.id}`, title: i.title }));

  // The posts that went out this month, by the moment each first went out,
  // with every channel it reached. Posts marked published by hand (posted
  // from the download kit) count on their calendar date.
  type PublishedRow = { item: Item; at: string | null; jobs: PublishJobView[] };
  let publishedRows: PublishedRow[] = [];
  if (view === "published") {
    const { start, end } = monthInZone(month, zone);
    const jobsInMonth = publishReady
      ? await supabase.from("publish_jobs").select("content_id, platform, status, published_at, updated_at, post_url, external_post_id").eq("brand_id", brand.id).eq("status", "published").gte("published_at", start.toISOString()).lt("published_at", end.toISOString())
      : { data: [], error: null };
    const jobRows = (jobsInMonth.error ? [] : (jobsInMonth.data ?? [])) as (PublishJobView & { content_id: string })[];
    const ids = [...new Set(jobRows.map((j) => j.content_id))];
    const [byJobR, byHandR] = await Promise.all([
      ids.length > 0 ? supabase.from("content_items").select(select).in("id", ids) : Promise.resolve({ data: [], error: null }),
      supabase.from("content_items").select(select).eq("brand_id", brand.id).eq("status", "published").gte("proposed_date", `${month}-01`).lte("proposed_date", `${month}-${lastDay}`),
    ]);
    const posts = new Map<string, Item>();
    for (const row of [...((byJobR.data ?? []) as unknown as Item[]), ...((byHandR.data ?? []) as unknown as Item[])]) posts.set(row.id, row);
    // Every channel of each post, so the list shows them all (also ones that went out in another month).
    const allJobs = ids.length > 0 ? ((await supabase.from("publish_jobs").select("content_id, platform, status, published_at, updated_at, post_url, external_post_id").in("content_id", [...posts.keys()])).data ?? []) as (PublishJobView & { content_id: string })[] : [];
    publishedRows = [...posts.values()]
      .filter(keep)
      .map((item) => {
        const jobs = allJobs.filter((j) => j.content_id === item.id);
        const times = jobs.filter((j) => j.status === "published").map((j) => publishedAt(j)).filter((t): t is string => Boolean(t)).sort();
        return { item, at: times[0] ?? null, jobs };
      })
      .filter((row) => row.jobs.length > 0 || row.item.status === "published")
      .sort((a, b) => (a.at ?? `${a.item.proposed_date}T12:00:00Z`).localeCompare(b.at ?? `${b.item.proposed_date}T12:00:00Z`))
      .reverse();
  }
  const publishedWhen = (row: PublishedRow) =>
    row.at
      ? new Date(row.at).toLocaleString("en-IN", { day: "numeric", month: "short", weekday: "short", hour: "numeric", minute: "2-digit", timeZone: brand.timezone ?? "Asia/Kolkata" })
      : row.item.proposed_date
        ? `${new Date(`${row.item.proposed_date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", weekday: "short", timeZone: "UTC" })} (posted by you)`
        : "";

  const firstWeekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const weeks = Math.ceil((firstWeekday + lastDay) / 7);
  const byDay = new Map<number, Item[]>();
  for (const item of items) {
    if (!item.proposed_date) continue;
    const day = Number(item.proposed_date.slice(8, 10));
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  // Today in the audience's time zone (not UTC), for the calendar's marker.
  const todayThere = dateInZone(now, zone);
  const todayNum = todayThere.startsWith(`${month}-`) ? Number(todayThere.slice(8, 10)) : -1;
  const agenda = await agendaP;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">Posts</h1>
          {editable && (
            <Link href="/content/new" className="btn min-h-9 px-3" title="One post on its own: written by the app's AI, by you with ChatGPT, or by you; a campaign is optional">
              + New post
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center overflow-hidden rounded-lg border border-border">
            <Link href={qs({ month: shift(month, -1) })} className="flex min-h-9 items-center bg-surface px-2 hover:bg-surface-2" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Link>
            <span className="min-w-36 bg-surface px-3 text-center text-sm font-semibold leading-9">{monthLabel}</span>
            <Link href={qs({ month: shift(month, 1) })} className="flex min-h-9 items-center bg-surface px-2 hover:bg-surface-2" aria-label="Next month"><ChevronRight className="h-4 w-4" /></Link>
          </div>
          <div className="flex max-w-full items-center overflow-x-auto whitespace-nowrap rounded-lg border border-border text-sm font-semibold">
            <Link href={qs({ view: "calendar" })} className={`min-h-9 px-3 leading-9 ${view === "calendar" ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`}>Calendar</Link>
            <Link href={qs({ view: "list" })} className={`min-h-9 px-3 leading-9 ${view === "list" ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`}>List</Link>
            <Link href={qs({ view: "published" })} className={`min-h-9 px-3 leading-9 ${view === "published" ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`}>Published</Link>
            {(toWrite > 0 || writingMode.mode === "batch") && (
              <Link
                href="/content/batch"
                className="min-h-9 bg-surface px-3 leading-9 hover:bg-surface-2"
                title={`${toWrite} post${toWrite === 1 ? "" : "s"} in the next 30 days still without a script: get them from ChatGPT (copy a prompt, paste the reply)`}
              >
                Write with ChatGPT{toWrite > 0 && <span className="ml-1.5 rounded-full bg-warn px-1.5 py-0.5 text-xs font-semibold text-bg">{toWrite}</span>}
              </Link>
            )}
            <Link href="/content/overview" className="min-h-9 bg-surface px-3 leading-9 hover:bg-surface-2" title="Every post, all time: by stage, month by month and per channel">Overview</Link>
            <Link href="/content/reserve" className="min-h-9 bg-surface px-3 leading-9 hover:bg-surface-2">Reserve shelf</Link>
            <Link href="/content/rejected" className="min-h-9 bg-surface px-3 leading-9 hover:bg-surface-2" title="Rejected posts to review and close: closed posts leave the calendar and lists">
              Rejected{rejected.toReview > 0 && <span className="ml-1.5 rounded-full bg-warn px-1.5 py-0.5 text-xs font-semibold text-bg">{rejected.toReview}</span>}
            </Link>
          </div>
          <a href={`/api/export/schedule?month=${month}`} className="btn-secondary min-h-9 px-3" title="A spreadsheet of this month's posts, for planning or for scheduling in each platform's own tools">
            <Download className="h-4 w-4" /> Month (CSV)
          </a>
        </div>
      </div>
      <p className="hint mb-4">
        Every post is here, on one calendar: planned, being written, waiting for your approval, approved and published. This is the
        page you use day to day. <Link href="/campaigns" className="font-medium text-accent">Campaigns</Link> decide what the posts are
        about; <Link href="/publish" className="font-medium text-accent">Channels</Link> is where they go out.
      </p>
      <Flash error={params.error} notice={params.notice} />

      {campaigns.length > 0 && (
        <div className="mb-4">
          <CampaignFilter
            options={campaignOptions}
            selected={noCampaign ? "none" : selectedCampaign}
            singleCount={((monthR.data ?? []) as unknown as Item[]).filter((i) => !i.campaign_id && i.status !== "rejected").length}
            hrefFor={Object.fromEntries([["", qs({ campaign: "" })], ["none", qs({ campaign: "none" })], ...campaigns.map((c) => [c.id, qs({ campaign: c.id })])])}
          />
        </div>
      )}

      {!dayKey && <AgendaPanel days={agenda.days} zone={agenda.zone} zoneName={zoneLabel(agenda.zone)} folded />}

      {!dayKey && (<>
      <details className="card mb-6">
        <summary className="cursor-pointer">
          <span className="font-semibold">{selectedCampaign ? `${campaignById.get(selectedCampaign)!.name}: ${monthLabel}` : noCampaign ? `Single posts: ${monthLabel}` : `${monthLabel}: where the posts are`}</span>
          <span className="hint">
            {" "}· {pipelineCount("planned")} post{pipelineCount("planned") === 1 ? "" : "s"}
            {pipelineCount("planned") > 0 ? `: ${shownPipeline.filter((st) => st.key !== "planned" && pipelineCount(st.key) > 0).map((st) => `${pipelineCount(st.key)} ${st.label.toLowerCase()}`).join(" · ")}` : ""}
          </span>
        </summary>
        <p className="mt-3 text-sm">
          {pipelineCount("planned") > 0 ? (
            <Link href={qs({ view: "list" })} className="font-semibold hover:underline">
              {pipelineCount("planned")} post{pipelineCount("planned") === 1 ? "" : "s"} in {monthLabel}
            </Link>
          ) : (
            <span className="font-semibold">No posts in {monthLabel}</span>
          )}
          <span className="hint"> · each post is in one of these steps:</span>
        </p>
        <ol className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          {shownPipeline.filter((stage) => stage.key !== "planned").map((stage, index, steps) => {
            const n = pipelineCount(stage.key);
            const active = stageKey === stage.key;
            const chip = (
              <>
                <span className="font-semibold">{n}</span>
                <span className="text-muted">{stage.label}</span>
              </>
            );
            return (
              <li key={stage.key} className="flex items-center gap-2">
                {n > 0 ? (
                  <Link
                    href={stage.key === "planned" ? qs({ view: "list" }) : qs({ view: "list", stage: stage.key })}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 hover:border-accent ${active ? "border-accent bg-accent/10" : "border-border bg-surface-2"}`}
                    title={`Show the ${n} post${n === 1 ? "" : "s"}`}
                  >
                    {chip}
                  </Link>
                ) : (
                  <span className="flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-1.5 opacity-60">{chip}</span>
                )}
                {index < steps.length - 1 && <ChevronRight className="h-4 w-4 text-muted" />}
              </li>
            );
          })}
        </ol>
        <p className="hint mt-3">
          Press a number to see those posts. A post moves left to right: written (by the app&apos;s AI, or by you with ChatGPT), its script approved
          by you, its video made from that script, watched and scheduled by you, then published at its time. Approved posts with no date wait on
          the reserve shelf ({onShelf} ready now; see the Reserve shelf tab). Use the month arrows and the campaign picker above to change what is counted.
        </p>
      </details>

      <details className="card mb-6">
        <summary className="cursor-pointer">
          <span className="font-semibold">Content mix this month</span>
          <span className="hint">
            {" "}· {top.length === 0 ? "no pillars yet" : top.map((pl) => `${pl.name} ${counted.length ? Math.round((counted.filter((i) => topOf(i.pillar_id) === pl.id).length / counted.length) * 100) : 0}% (target ${Number(pl.target_share)}%)`).join(" · ")}
          </span>
        </summary>
        <div className="mt-3" />
        {top.length === 0 ? (
          <p className="hint">Approve the Brand Constitution to set the target mix.</p>
        ) : (
          <ul className="space-y-3">
            {top.map((pillar) => {
              const n = counted.filter((i) => topOf(i.pillar_id) === pillar.id).length;
              const actual = counted.length === 0 ? 0 : Math.round((n / counted.length) * 100);
              return (
                <li key={pillar.id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span>{pillar.name}</span>
                    <span><span className="font-semibold">{actual}% planned</span> <span className="text-muted">· target {Number(pillar.target_share)}%</span></span>
                  </div>
                  <div className="h-2 rounded-full bg-surface-2"><div className="h-2 rounded-full bg-accent" style={{ width: `${actual}%` }} /></div>
                </li>
              );
            })}
          </ul>
        )}
      </details>
      </>)}

      {editable && counted.length === 0 && !selectedCampaign && !dayKey && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">Fill this month from your idea library</h2>
          <form action={planMonthAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="month" value={month} />
            <div>
              <label className="label" htmlFor="count">Number of pieces</label>
              <input className="input w-32" id="count" name="count" type="number" min={1} max={60} defaultValue={20} />
            </div>
            <button className="btn">Plan from the idea library</button>
          </form>
          <p className="hint mt-2">
            This lays out ideas you already have (saved from Research, typed in yourself, or left over from a campaign) across the
            month: split by pillar share, on your posting days, and each one starts being written straight away. It does not invent
            topics; if the library is empty, nothing is planned. To have AI propose what to post about, use{" "}
            <Link href="/campaigns" className="font-medium text-accent">Campaigns → Ask AI for new suggestions</Link> instead.
          </p>
        </section>
      )}

      {awaiting.length > 0 && brand.role === "owner" && !dayKey && (
        <section className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">Awaiting your approval ({awaiting.length})</h2>
          <form action={approveContent}>
            <input type="hidden" name="back" value={qs({})} />
            <InPlaceBulkBar actions={["approve", "reject", "delete"]} primary="approve" />
            <ListNavScope name="Posts · Awaiting your approval" items={navItems(awaiting)}>
              <ul className="mb-3 space-y-2">{slicePage(awaiting, params.wp).rows.map((item) => row(item, true, "awaiting"))}</ul>
            </ListNavScope>
            <Pager page={slicePage(awaiting, params.wp).page} path="/content" params={pageParams} param="wp" label="posts" />
            <p className="hint mt-2">Approving locks the wording; nothing is published yet. Then watch the finished video and slides and schedule it (on the post, or Needs me → Ready to schedule). Any later change to the words needs approval again.</p>
          </form>
        </section>
      )}

      {view === "published" ? (
        <section className="mb-8">
          <h2 className="mb-1 text-lg font-semibold">Published in {monthLabel} ({publishedRows.length})</h2>
          <p className="hint mb-3">Every post that went out this month, newest first, with the channels it reached. Use the arrows above to see other months.</p>
          {publishedRows.length === 0 ? (
            <p className="hint card">Nothing was published in {monthLabel}.</p>
          ) : (
            <>
            <ListNavScope name={`Published in ${monthLabel}`} items={navItems(publishedRows.map((r) => r.item))}>
            <ul className="space-y-2">
              {slicePage(publishedRows, params.pp).rows.map((row) => (
                <li key={row.item.id} className="card" style={campaignBorder(row.item)}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <Link href={`/content/${row.item.id}?from=month-${month}`} className="font-semibold hover:underline">{row.item.title}</Link>
                      <p className="hint mt-1">
                        {publishedWhen(row)} · {pillarName(row.item.pillar_id)} · {FORMAT_LABEL[row.item.format]}
                      </p>
                    </div>
                    {(() => {
                      const stage = postStage(row.item, row.jobs);
                      return <span className={`badge ${STAGE_TONE[stage] ?? ""}`}>{STAGE_LABEL[stage]}</span>;
                    })()}
                  </div>
                  {row.jobs.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {row.jobs.map((j) => (
                        <li key={j.platform} className="flex flex-wrap items-center gap-1.5">
                          <span className={j.status === "published" ? "font-medium text-ok" : j.status === "failed" ? "font-medium text-danger" : "font-medium text-muted"}>
                            {isSocialPlatform(j.platform) ? PLATFORM_LABEL[j.platform] : j.platform}
                            {j.status === "published" ? " ✓" : j.status === "failed" ? " (failed)" : " (waiting)"}
                          </span>
                          {j.status === "published" &&
                            postLinks(j.platform, j.external_post_id, j.post_url).map((link) => (
                              <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" className="text-accent underline-offset-2 hover:underline">
                                {link.label.replace("Open the ", "")} ↗
                              </a>
                            ))}
                        </li>
                      ))}
                    </ul>
                  )}
                  <PostPreview id={row.item.id} label="Preview script and video" />
                </li>
              ))}
            </ul>
            </ListNavScope>
            <Pager page={slicePage(publishedRows, params.pp).page} path="/content" params={pageParams} param="pp" label="posts" />
            </>
          )}
        </section>
      ) : view === "list" ? (
        <section className="mb-8">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-x-3 text-lg font-semibold">
            {dayKey ? `${new Date(`${dayKey}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })} (${listItems.length})` : stageLabel ? `${stageLabel} · ${monthLabel} (${listItems.length})` : monthLabel}
            {dayKey && <Link href={qs({ view: "calendar" })} className="text-sm font-normal text-accent hover:underline">← Back to the calendar</Link>}
            {(stageLabel || dayKey) && <Link href={qs({ view: "list" })} className="text-sm font-normal text-accent hover:underline">Show every post of the month</Link>}
          </h2>
          {stageKey === "needs_script" && (
            <p className="hint mb-2">
              These get their scripts from ChatGPT: open the campaign and press Get the scripts, or{" "}
              <Link href="/content/batch" className="text-accent hover:underline">get every missing script here</Link>.
            </p>
          )}
          {listItems.length === 0 ? (
            <p className="hint card">{stageLabel ? `No post of ${monthLabel} is at this point.` : `Nothing planned for ${monthLabel}.`}</p>
          ) : editable ? (
            <form>
              <input type="hidden" name="back" value={qs({})} />
              <InPlaceBulkBar actions={brand.role === "owner" ? (stageKey === "ready_for_approval" || stageKey === "needs_revision" ? ["approve", "reject", "delete"] : ["reject", "delete"]) : ["delete"]} primary={brand.role === "owner" && (stageKey === "ready_for_approval" || stageKey === "needs_revision") ? "approve" : undefined} />
              {editable && <GroupIntoCampaign campaigns={campaigns.filter((c) => !c.ends_on || c.ends_on >= todayThere).map((c) => ({ id: c.id, name: c.name }))} />}
              <ListNavScope name={`Posts · ${stageLabel ?? monthLabel}`} items={navItems(listItems)}>
                <ul className="space-y-2">{slicePage(listItems, params.page).rows.map((item) => row(item, item.status !== "published", `month-${month}`))}</ul>
              </ListNavScope>
            </form>
          ) : (
            <ListNavScope name={`Posts · ${stageLabel ?? monthLabel}`} items={navItems(listItems)}>
              <ul className="space-y-2">{slicePage(listItems, params.page).rows.map((item) => row(item, false, `month-${month}`))}</ul>
            </ListNavScope>
          )}
          <Pager page={slicePage(listItems, params.page).page} path="/content" params={pageParams} param="page" label="posts" />
        </section>
      ) : (
        <section className="mb-8">
          <div className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="grid grid-cols-7 border-b border-border bg-surface-2 text-center text-xs font-semibold text-muted">
              {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
            </div>
            <CalendarDnd>
            <div className="grid grid-cols-7">
              {Array.from({ length: weeks * 7 }).map((_, cell) => {
                const dayNum = cell - firstWeekday + 1;
                const inMonth = dayNum >= 1 && dayNum <= lastDay;
                // Every post of the day: scheduled first, then approved, then the rest (each by time).
                const dayItems = inMonth ? calendarOrder(byDay.get(dayNum) ?? [], stageOf, (i) => timeOf.get(i.id)?.at) : [];
                const isToday = dayNum === todayNum;
                const dayDate = `${month}-${String(dayNum).padStart(2, "0")}`;
                return (
                  <DropDay key={cell} date={dayDate} droppable={editable && inMonth && dayDate >= todayThere} className={`min-h-24 border-b border-r border-border p-1.5 ${inMonth ? "" : "bg-surface-2/40"} ${cell % 7 === 6 ? "border-r-0" : ""}`}>
                    {inMonth && (
                      <>
                        <div className={`mb-1 text-right text-xs ${isToday ? "font-bold text-accent" : "text-muted"}`}>
                          {isToday ? <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-text">{dayNum}</span> : dayNum}
                        </div>
                        <div className="space-y-1">
                          {dayItems.map((item) => {
                            // Published and rejected posts stay where they are; anything else can be dragged to another day.
                            const movable = editable && item.status !== "published" && item.status !== "rejected";
                            return (
                              <DragPost key={item.id} id={item.id} movable={movable} href={`/content/${item.id}?from=month-${month}`} title={`${timeLabel(item.id) ? `${timeLabel(item.id)} · ` : ""}${item.title} — ${STAGE_LABEL[stageOf(item)]}`} className="flex items-center gap-1 rounded bg-surface-2 px-1 py-0.5 text-[11px] leading-tight hover:bg-border" style={campaignBorder(item)}>
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: STAGE_DOT[stageOf(item)] ?? "#94a3b8" }} />
                                <span className="truncate">{item.title}</span>
                              </DragPost>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </DropDay>
                );
              })}
            </div>
            </CalendarDnd>
          </div>
          <p className="mt-3 text-xs text-muted">
            Each day lists every post: scheduled (and published) first, then approved, then the rest; each group by posting time.
            {editable && " Drag a post to another day to move it (on a computer): your date is kept, a scheduled post is scheduled again for its new day, and its campaign's dates widen to include it when needed. On a phone, change the date on the post's page."}
          </p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {STAGE_ORDER.filter((key) => key !== "reserve").map((key) => (
              <span key={key} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: STAGE_DOT[key] }} />{STAGE_LABEL[key]}</span>
            ))}
            <span className="flex items-center gap-1.5" title="Each campaign has its own colour, the same as in the campaign picker above. It says nothing about who wrote the post.">
              <span className="h-3 w-1 rounded-sm" style={{ backgroundColor: campaigns[0] ? campaignColor(campaigns[0]) : "#14b8a6" }} />
              Coloured edge: the post&apos;s campaign (no edge: a single post)
            </span>
          </div>
        </section>
      )}

      {undated.length > 0 && !dayKey && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Without a date ({undated.length})</h2>
          {editable ? (
            <form>
              <input type="hidden" name="back" value={qs({})} />
              <InPlaceBulkBar actions={brand.role === "owner" ? ["reject", "delete"] : ["delete"]} />
              {editable && <GroupIntoCampaign campaigns={campaigns.filter((c) => !c.ends_on || c.ends_on >= todayThere).map((c) => ({ id: c.id, name: c.name }))} />}
              <ListNavScope name="Posts · Without a date" items={navItems(undated)}>
                <ul className="space-y-2">{slicePage(undated, params.up).rows.map((item) => row(item, item.status !== "published", "undated"))}</ul>
              </ListNavScope>
            </form>
          ) : (
            <ListNavScope name="Posts · Without a date" items={navItems(undated)}>
              <ul className="space-y-2">{slicePage(undated, params.up).rows.map((item) => row(item, false, "undated"))}</ul>
            </ListNavScope>
          )}
          <Pager page={slicePage(undated, params.up).page} path="/content" params={pageParams} param="up" label="posts" />
        </section>
      )}
    </div>
  );
}
