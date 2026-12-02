import type { Metadata } from "next";
import Link from "@/components/app-link";
import { Plus } from "lucide-react";
import { Flash } from "@/components/flash";
import { CampaignProposals } from "@/components/campaign-proposals";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { campaignColor, type Campaign } from "@/lib/campaigns/types";
import { campaignTiming, countStages, filterCampaigns, parseCampaignFilter, timingText, TIMING_LABEL, type Timing } from "@/lib/campaigns/overview";
import { postStage, type Stage } from "@/lib/content/stage";
import { CampaignStages } from "@/components/campaign-stages";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";

export const metadata: Metadata = { title: "Campaigns" };
// "Ask AI for new suggestions" keeps working after the page has answered.
export const maxDuration = 300;

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  if (!(await tableReady(supabase, "campaigns"))) {
    return (
      <div className="max-w-2xl">
        <h1 className="mb-4 text-2xl font-bold">Campaigns</h1>
        <div role="alert" className="card border-warn">
          <p className="text-sm">This feature needs database migration <code>0007_campaigns_and_media.sql</code>, which has not been applied yet. Run it in Supabase and this page will come to life.</p>
        </div>
      </div>
    );
  }

  const { data, error } = await supabase
    .from("campaigns")
    .select("id, name, brief, objective, status, pillar_id, starts_on, ends_on, target_count, color, created_at, brand_id")
    .eq("brand_id", brand.id)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const campaigns = (data ?? []) as Campaign[];

  // Every campaign post's point in the flow (its status, its video and its channels).
  type PostRow = { id: string; campaign_id: string; status: string; format: string | null; proposed_date: string | null; video_asset_id: string | null; render_status: string | null; slide_asset_ids: string[] | null; slides_status: string | null };
  const posts: PostRow[] = [];
  if (campaigns.length > 0) {
    const { data: rows } = await supabase
      .from("content_items")
      .select("id, campaign_id, status, format, proposed_date, video_asset_id, render_status, slide_asset_ids, slides_status")
      .eq("brand_id", brand.id)
      .not("campaign_id", "is", null)
      .neq("status", "rejected")
      .limit(5000);
    posts.push(...((rows ?? []) as PostRow[]));
  }
  const approved = posts.filter((p) => p.status === "approved" || p.status === "published").map((p) => p.id);
  const jobsOf = new Map<string, { status: string }[]>();
  for (let i = 0; i < approved.length; i += 300) {
    const { data: jobs } = await supabase.from("publish_jobs").select("content_id, status").in("content_id", approved.slice(i, i + 300));
    for (const j of (jobs ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  }
  const { readCampaignWriting } = await import("@/lib/campaigns/writing");
  const writing = await readCampaignWriting(supabase, brand.id);
  const chatOf = (id: string) => writing.get(id) === "chat";
  const stagesOf = new Map<string, Stage[]>();
  for (const p of posts) {
    const stage = postStage(p, p.status === "approved" || p.status === "published" ? (jobsOf.get(p.id) ?? []) : undefined);
    stagesOf.set(p.campaign_id, [...(stagesOf.get(p.campaign_id) ?? []), stage]);
  }

  // Today in the brand's time zone: what is running, upcoming or finished.
  let today = new Date().toISOString().slice(0, 10);
  try {
    const { dateInZone } = await import("@/lib/content/posting-schedule");
    today = dateInZone(new Date(), (brand as { timezone?: string | null }).timezone || "Asia/Singapore");
  } catch {
    // UTC date.
  }
  const filter = parseCampaignFilter(flash as Record<string, string | string[] | undefined>);
  const shown = filterCampaigns(campaigns, filter, today, chatOf);
  const tally = { all: campaigns.length, running: 0, upcoming: 0, finished: 0 } as Record<Timing | "all", number>;
  for (const c of campaigns) tally[campaignTiming(c, today)] += 1;
  const searching = Boolean(filter.q) || filter.writer !== "any";
  const link = (over: Partial<Record<string, string>>) => {
    const sp = new URLSearchParams({ ...(filter.q ? { q: filter.q } : {}), ...(filter.writer !== "any" ? { writer: filter.writer } : {}), ...(filter.sort !== "start" ? { sort: filter.sort } : {}), ...(filter.show !== "all" ? { show: filter.show } : {}) });
    for (const [k, v] of Object.entries(over)) if (v) sp.set(k, v); else sp.delete(k);
    const q = sp.toString();
    return `/campaigns${q ? `?${q}` : ""}`;
  };

  const row = (c: Campaign) => {
    const timing = campaignTiming(c, today);
    const { total, published, counts } = countStages(stagesOf.get(c.id) ?? [], chatOf(c.id));
    return (
      <li key={c.id} className="card" style={{ borderLeft: `4px solid ${campaignColor(c)}` }}>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1">
            <Link href={`/campaigns/${c.id}`} className="font-semibold hover:underline">{c.name}</Link>
            {c.objective && <p className="hint mt-0.5 line-clamp-1">{c.objective}</p>}
          </div>
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={`badge ${timing === "running" ? "border-ok text-ok" : timing === "upcoming" ? "border-accent text-accent" : ""}`}>{TIMING_LABEL[timing]}</span>
            {chatOf(c.id) && <span className="badge">ChatGPT</span>}
            {c.status === "paused" && <span className="badge border-warn text-warn">Paused</span>}
          </span>
        </div>
        <p className="hint mt-1 text-xs">
          {c.starts_on || c.ends_on ? `${c.starts_on ? shortDate(c.starts_on) : "now"} – ${c.ends_on ? shortDate(c.ends_on) : "no end"}` : "No dates"} · {timingText(c, today)}
          {c.target_count ? ` · target ${c.target_count} posts` : ""}
        </p>
        <div className="mt-2">
          <CampaignStages counts={counts} total={total} published={published} target={c.target_count} compact />
        </div>
      </li>
    );
  };
  const section = (title: string, list: Campaign[], key: Timing) =>
    list.length === 0 ? null : (
      <section key={key} className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">{title} ({list.length})</h2>
        <ul className="space-y-3">{list.slice(0, 20).map(row)}</ul>
        {list.length > 20 && <Link href={link({ show: key })} className="mt-2 inline-block text-sm font-medium text-accent hover:underline">Show all {list.length}</Link>}
      </section>
    );
  const page = slicePage(shown, flash.page, 20);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Campaigns</h1>
        {canEdit(brand.role) && (
          <Link href="/campaigns/new" className="btn"><Plus className="h-4 w-4" /> New campaign</Link>
        )}
      </div>
      <p className="hint mb-4">
        A campaign is a theme for a run of posts over chosen dates. Its posts go on the shared calendar in{" "}
        <Link href="/content" className="font-medium text-accent">Posts</Link>, written by the app&apos;s AI or by you with ChatGPT. Each campaign has its
        own colour, also on the calendar.
      </p>
      <Flash error={flash.error} notice={flash.notice} />
      <CampaignProposals />

      {campaigns.length === 0 ? (
        <p className="hint card">No campaigns yet. Create your first one to start producing posts around a theme.</p>
      ) : (
        <>
          {/* Search and filters: by words, by time (running, upcoming, finished), by who writes. */}
          <div className="card mb-4 space-y-3">
            <div className="flex flex-wrap gap-1.5 text-sm" role="tablist" aria-label="When">
              {(["all", "running", "upcoming", "finished"] as const).map((key) => (
                <Link
                  key={key}
                  href={link({ show: key === "all" ? undefined : key, page: undefined })}
                  role="tab"
                  aria-selected={filter.show === key}
                  className={`rounded-full border px-3 py-1 ${filter.show === key ? "border-accent bg-accent text-accent-text" : "border-border hover:border-accent"}`}
                >
                  {key === "all" ? "All" : TIMING_LABEL[key]} <span className="opacity-80">{tally[key]}</span>
                </Link>
              ))}
            </div>
            <form method="get" className="flex flex-wrap items-end gap-2">
              {filter.show !== "all" && <input type="hidden" name="show" value={filter.show} />}
              <div className="min-w-48 flex-1">
                <label className="label" htmlFor="q">Search</label>
                <input className="input" id="q" name="q" defaultValue={filter.q} placeholder="Name, aim or brief" />
              </div>
              <div>
                <label className="label" htmlFor="writer">Written by</label>
                <select className="input w-auto" id="writer" name="writer" defaultValue={filter.writer}>
                  <option value="any">Anyone</option>
                  <option value="app">The app&apos;s AI</option>
                  <option value="chat">You, with ChatGPT</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sort">Sort</label>
                <select className="input w-auto" id="sort" name="sort" defaultValue={filter.sort}>
                  <option value="start">By dates</option>
                  <option value="newest">Newest first</option>
                  <option value="name">By name</option>
                </select>
              </div>
              <button className="btn-secondary min-h-10">Apply</button>
              {(searching || filter.sort !== "start") && <Link href={link({ q: undefined, writer: undefined, sort: undefined, page: undefined })} className="min-h-10 px-2 text-sm leading-10 text-accent hover:underline">Clear</Link>}
            </form>
          </div>

          {shown.length === 0 ? (
            <p className="hint card">No campaign matches. <Link href="/campaigns" className="text-accent hover:underline">Show all</Link>.</p>
          ) : filter.show === "all" && !searching && filter.sort === "start" ? (
            <>
              {section("Running now", shown.filter((c) => campaignTiming(c, today) === "running"), "running")}
              {section("Upcoming", shown.filter((c) => campaignTiming(c, today) === "upcoming"), "upcoming")}
              {(() => {
                const done = shown.filter((c) => campaignTiming(c, today) === "finished");
                return done.length === 0 ? null : (
                  <details className="mb-6">
                    <summary className="cursor-pointer text-lg font-semibold">Finished ({done.length})</summary>
                    <ul className="mt-2 space-y-3">{done.slice(0, 20).map(row)}</ul>
                    {done.length > 20 && <Link href={link({ show: "finished" })} className="mt-2 inline-block text-sm font-medium text-accent hover:underline">Show all {done.length}</Link>}
                  </details>
                );
              })()}
            </>
          ) : (
            <>
              <ul className="space-y-3">{page.rows.map(row)}</ul>
              <Pager page={page.page} path="/campaigns" params={flash as Record<string, string | string[] | undefined>} label="campaigns" />
            </>
          )}
        </>
      )}
    </div>
  );
}

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
