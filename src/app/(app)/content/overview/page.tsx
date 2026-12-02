import type { Metadata } from "next";
import Link from "@/components/app-link";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { postStage, STAGE_LABEL, STAGE_TONE, type Stage } from "@/lib/content/stage";
import { CAMPAIGN_STAGES, stageKey, type CampaignStageKey } from "@/lib/campaigns/overview";
import { FORMAT_LABEL } from "@/lib/content/labels";
import { PLATFORM_LABEL, isSocialPlatform } from "@/lib/social/core";
import { pillarOptions } from "@/lib/pillar-options";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";

export const metadata: Metadata = { title: "Posts overview" };

// Every post of the brand, all time: how many are at each point of the flow,
// month by month, and on each channel. Filters narrow it to a campaign, a
// pillar or a format; a number opens the posts behind it.

type Row = {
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

const monthName = (m: string) => (m === "none" ? "No date (reserve)" : new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }));

export default async function PostsOverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const [postsR, campaignsR, pillarsR, publishedR] = await Promise.all([
    supabase.from("content_items").select("id, title, status, format, proposed_date, video_asset_id, render_status, slide_asset_ids, slides_status, pillar_id, campaign_id").eq("brand_id", brand.id).neq("status", "rejected").order("proposed_date", { ascending: false, nullsFirst: true }).limit(10000),
    supabase.from("campaigns").select("id, name").eq("brand_id", brand.id).order("created_at", { ascending: false }),
    supabase.from("content_pillars").select("id, name, parent_id, sort_order").eq("brand_id", brand.id),
    supabase.from("publish_jobs").select("content_id, platform").eq("brand_id", brand.id).eq("status", "published").limit(20000),
  ]);
  const all = (postsR.data ?? []) as Row[];
  const campaigns = (campaignsR.data ?? []) as { id: string; name: string }[];
  const pillars = (pillarsR.data ?? []) as { id: string; name: string; parent_id: string | null; sort_order: number }[];

  // Filters: a campaign, a pillar (a main pillar includes its sub-pillars), a format.
  const campaign = campaigns.some((c) => c.id === params.campaign) ? params.campaign! : "";
  const pillar = pillars.some((p) => p.id === params.pillar) ? params.pillar! : "";
  const format = params.format && FORMAT_LABEL[params.format] ? params.format : "";
  const inPillar = (id: string | null) => !pillar || id === pillar || pillars.find((p) => p.id === id)?.parent_id === pillar;
  const posts = all.filter((p) => (!campaign || p.campaign_id === campaign) && inPillar(p.pillar_id) && (!format || p.format === format));

  // Each post's point in the flow (its channels decide scheduled / published).
  const approvedIds = posts.filter((p) => p.status === "approved" || p.status === "published").map((p) => p.id);
  const jobsOf = new Map<string, { status: string }[]>();
  for (let i = 0; i < approvedIds.length; i += 300) {
    const { data } = await supabase.from("publish_jobs").select("content_id, status").in("content_id", approvedIds.slice(i, i + 300));
    for (const j of (data ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
  }
  const [{ readCampaignWriting }, { readWritingMode }] = await Promise.all([import("@/lib/campaigns/writing"), import("@/lib/content/batch")]);
  const [writing, mode] = await Promise.all([readCampaignWriting(supabase, brand.id), readWritingMode(supabase, brand.id)]);
  const chatFor = (p: Row) => mode.mode === "batch" || (p.campaign_id ? writing.get(p.campaign_id) === "chat" : false);
  const staged = posts.map((p) => {
    const stage: Stage = postStage(p, p.status === "approved" || p.status === "published" ? (jobsOf.get(p.id) ?? []) : undefined);
    return { ...p, stage, key: stageKey(stage, chatFor(p)) };
  });

  // Totals by point of the flow, and month by month.
  const total = staged.filter((p) => p.key).length;
  const count = (list: typeof staged, key: CampaignStageKey) => list.filter((p) => p.key === key).length;
  const shownStages = CAMPAIGN_STAGES.filter((s) => count(staged, s.key) > 0);
  const months = [...new Set(staged.map((p) => (p.proposed_date ? p.proposed_date.slice(0, 7) : "none")))].sort((a, b) => (a === "none" ? -1 : b === "none" ? 1 : b.localeCompare(a)));
  const ofMonth = (m: string) => staged.filter((p) => (p.proposed_date ? p.proposed_date.slice(0, 7) : "none") === m);

  // Published per channel (each post once per channel).
  const ids = new Set(posts.map((p) => p.id));
  const perChannel = new Map<string, Set<string>>();
  for (const j of (publishedR.data ?? []) as { content_id: string; platform: string }[]) {
    if (!ids.has(j.content_id)) continue;
    perChannel.set(j.platform, (perChannel.get(j.platform) ?? new Set()).add(j.content_id));
  }

  const qs = (over: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    const merged = { campaign, pillar, format, stage: params.stage, month: params.month, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) sp.set(k, v);
    const q = sp.toString();
    return `/content/overview${q ? `?${q}` : ""}`;
  };

  // A number opened: the posts behind it, across all time (or one month).
  const listStage = CAMPAIGN_STAGES.find((s) => s.key === params.stage);
  const listMonth = params.month && (params.month === "none" || /^\d{4}-\d{2}$/.test(params.month)) ? params.month : undefined;
  const listed = listStage || listMonth ? staged.filter((p) => (!listStage || p.key === listStage.key) && (!listMonth || (p.proposed_date ? p.proposed_date.slice(0, 7) : "none") === listMonth)) : [];
  const page = slicePage(listed, params.page, 50);

  return (
    <div>
      <Link href="/content" className="hint">← Posts</Link>
      <h1 className="mb-1 mt-2 text-2xl font-bold">Posts overview</h1>
      <p className="hint mb-4">Every post, all time: where each one is, month by month, and on which channels. Press a number to see those posts.</p>

      <form method="get" className="card mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="campaign">Campaign</label>
          <select className="input w-auto max-w-64" id="campaign" name="campaign" defaultValue={campaign}>
            <option value="">All campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>{c.name.slice(0, 60)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pillar">Pillar</label>
          <select className="input w-auto max-w-64" id="pillar" name="pillar" defaultValue={pillar}>
            <option value="">All pillars</option>
            {pillarOptions(pillars).map(({ pillar: p, sub }) => (
              <option key={p.id} value={p.id}>{sub ? `— ${p.name}` : p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="format">Format</label>
          <select className="input w-auto" id="format" name="format" defaultValue={format}>
            <option value="">All formats</option>
            {Object.entries(FORMAT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <button className="btn-secondary min-h-10">Apply</button>
        {(campaign || pillar || format) && <Link href="/content/overview" className="min-h-10 px-2 text-sm leading-10 text-accent hover:underline">Clear</Link>}
      </form>

      {/* Totals by point of the flow */}
      <section className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Link href={qs({ stage: undefined, month: undefined })} className="card block hover:border-accent">
          <p className="hint">All posts</p>
          <p className="mt-1 text-2xl font-bold">{total}</p>
        </Link>
        {shownStages.map((s) => (
          <Link key={s.key} href={qs({ stage: s.key, month: undefined, page: undefined })} className={`card block hover:border-accent ${params.stage === s.key ? "border-accent" : ""}`}>
            <p className="hint">{s.label}</p>
            <p className="mt-1 text-2xl font-bold">{count(staged, s.key)}</p>
          </Link>
        ))}
      </section>

      {/* Published per channel */}
      <section className="card mb-6">
        <h2 className="mb-2 font-semibold">Published per channel</h2>
        {perChannel.size === 0 ? (
          <p className="hint">Nothing published yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            {[...perChannel].sort((a, b) => b[1].size - a[1].size).map(([platform, set]) => (
              <li key={platform}>
                <span className="font-semibold">{set.size}</span> on {isSocialPlatform(platform) ? PLATFORM_LABEL[platform] : platform}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Month by month */}
      <section className="card mb-6 overflow-x-auto">
        <h2 className="mb-2 font-semibold">Month by month</h2>
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted">
              <th className="py-1.5 pr-3 font-medium">Month</th>
              <th className="py-1.5 pr-3 text-right font-medium">All</th>
              {shownStages.map((s) => (
                <th key={s.key} className="py-1.5 pr-3 text-right font-medium">{s.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((m) => {
              const rows = ofMonth(m);
              return (
                <tr key={m} className="border-b border-border/60">
                  <td className="py-1.5 pr-3">
                    <Link href={qs({ month: m, stage: undefined, page: undefined })} className="hover:underline">{monthName(m)}</Link>
                  </td>
                  <td className="py-1.5 pr-3 text-right font-semibold">{rows.filter((p) => p.key).length}</td>
                  {shownStages.map((s) => {
                    const n = count(rows, s.key);
                    return (
                      <td key={s.key} className="py-1.5 pr-3 text-right">
                        {n > 0 ? <Link href={qs({ month: m, stage: s.key, page: undefined })} className="text-accent hover:underline">{n}</Link> : <span className="text-muted">·</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* The posts behind a number */}
      {(listStage || listMonth) && (
        <section className="mb-8" id="list">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-x-3 text-lg font-semibold">
            {[listStage?.label, listMonth ? monthName(listMonth) : "all time"].filter(Boolean).join(" · ")} ({listed.length})
            <Link href={qs({ stage: undefined, month: undefined, page: undefined })} className="text-sm font-normal text-accent hover:underline">Close the list</Link>
          </h2>
          {listed.length === 0 ? (
            <p className="hint card">No posts here.</p>
          ) : (
            <>
              <ul className="space-y-2">
                {page.rows.map((p) => (
                  <li key={p.id} className="card flex flex-wrap items-center gap-3">
                    <Link href={`/content/${p.id}`} className="min-w-0 flex-1 font-medium hover:underline">{p.title}</Link>
                    <span className="hint">
                      {p.proposed_date ?? "no date"} · {FORMAT_LABEL[p.format ?? ""] ?? p.format}
                      {p.campaign_id ? ` · ${campaigns.find((c) => c.id === p.campaign_id)?.name.slice(0, 40) ?? ""}` : ""}
                    </span>
                    <span className={`badge ${STAGE_TONE[p.stage] ?? ""}`}>{STAGE_LABEL[p.stage]}</span>
                  </li>
                ))}
              </ul>
              <Pager page={page.page} path="/content/overview" params={params} label="posts" />
            </>
          )}
        </section>
      )}
    </div>
  );
}
