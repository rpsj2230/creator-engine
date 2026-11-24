import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { attachAsset, createCampaignPost, deleteCampaign, detachAsset, planCampaignPosts, updateCampaign } from "@/app/campaign-actions";
import { requestIdeasAction } from "@/app/campaign-proposal-actions";
import { CampaignFields } from "@/components/campaign-form";
import { Flash, type FlashParams } from "@/components/flash";
import { ResearchPanel, type PanelIdea, type PanelItem, type PanelSource } from "@/components/research-panel";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { readAiTask } from "@/lib/ai-task";
import { isRunning } from "@/lib/ai-task-core";
import { AiTaskStatus } from "@/components/ai-task-status";
import { ASSET_KIND_LABEL, CAMPAIGN_STATUS_LABEL, campaignColor, type Campaign, type MediaAsset } from "@/lib/campaigns/types";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/content/labels";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Campaign" };
// "Generate ideas" keeps working after the page has answered.
export const maxDuration = 300;

type Post = { id: string; title: string; status: string; proposed_date: string | null };

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const { id } = await params;
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  if (!(await tableReady(supabase, "campaigns"))) notFound();

  const { data: campaign } = await supabase.from("campaigns").select("*").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!campaign) notFound();
  const c = campaign as Campaign;
  const path = `/campaigns/${c.id}`;
  const ideasTask = await readAiTask(supabase, brand.id, "campaign_ideas", c.id);
  const ideasWorking = isRunning(ideasTask, new Date());

  const [pillarsR, postsR, attachedR, libraryR, sourcesR, ideasR] = await Promise.all([
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
    supabase.from("content_items").select("id, title, status, proposed_date").eq("campaign_id", id).order("proposed_date", { nullsFirst: false }),
    supabase.from("campaign_assets").select("asset_id, media_assets(id, kind, title)").eq("campaign_id", id),
    supabase.from("media_assets").select("id, kind, title").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(200),
    supabase.from("research_sources").select("*").eq("brand_id", brand.id).eq("campaign_id", id).order("created_at"),
    supabase
      .from("ideas")
      .select("id, title, angle, origin, status, source_url, pillar_id, campaign_id")
      .eq("campaign_id", id)
      .neq("status", "rejected")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  const failed = pillarsR.error ?? postsR.error ?? attachedR.error ?? libraryR.error ?? sourcesR.error ?? ideasR.error;
  if (failed) throw new Error(failed.message);

  const pillars = (pillarsR.data ?? []) as Pillar[];
  const posts = (postsR.data ?? []) as Post[];
  const sources = (sourcesR.data ?? []) as PanelSource[];
  const ideas = (ideasR.data ?? []) as PanelIdea[];
  const attached = (attachedR.data ?? []).map((r) => (Array.isArray(r.media_assets) ? r.media_assets[0] : r.media_assets)).filter(Boolean) as Pick<MediaAsset, "id" | "kind" | "title">[];
  const attachedIds = new Set(attached.map((a) => a.id));
  const library = ((libraryR.data ?? []) as Pick<MediaAsset, "id" | "kind" | "title">[]).filter((a) => !attachedIds.has(a.id));

  let items: PanelItem[] = [];
  if (sources.length > 0) {
    const { data, error } = await supabase
      .from("research_items")
      .select("id, title, url, summary, published_at, source_id")
      .eq("brand_id", brand.id)
      .eq("dismissed", false)
      .in("source_id", sources.map((s) => s.id))
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(40);
    if (error) throw new Error(error.message);
    items = (data ?? []) as PanelItem[];
  }

  const editable = canEdit(brand.role);
  const usableIdeas = ideas.filter((i) => i.status === "new" || i.status === "shortlisted").length;

  return (
    <div>
      <Link href="/campaigns" className="hint">← Campaigns</Link>
      <div className="mb-4 mt-2 flex flex-wrap items-center gap-2">
        <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: campaignColor(c) }} />
        <h1 className="text-2xl font-bold">{c.name}</h1>
        <span className="badge">{CAMPAIGN_STATUS_LABEL[c.status]}</span>
        <Link href={`/content?campaign=${c.id}`} className="btn-secondary ml-auto min-h-9">View on calendar</Link>
      </div>
      <Flash {...flash} />

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-8">
          <section>
            <h2 className="mb-2 text-lg font-semibold">Posts ({posts.length})</h2>
          {editable && (
                <form action={requestIdeasAction} className="card mb-3 flex flex-wrap items-center justify-between gap-3">
                  <input type="hidden" name="campaign_id" value={c.id} />
                  <div>
                  <h3 className="font-semibold">Let AI fill this campaign</h3>
                  <p className="hint">Generates ideas from the brief, this campaign&apos;s research and its media.</p>
                </div>
                  <button className="btn-secondary" disabled={ideasWorking}>{ideasWorking ? "The AI is working…" : "Generate ideas"}</button>
              </form>
          )}
          <div className="mb-3">
            <AiTaskStatus task={ideasTask} />
          </div>
            {editable && (
              <div className="card mb-3 space-y-3">
                <form action={planCampaignPosts} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={c.id} />
                  <div>
                    <label className="label" htmlFor="count">Posts to plan</label>
                    <input className="input w-28" id="count" name="count" type="number" min={1} max={60} defaultValue={c.target_count ?? 10} />
                  </div>
                  <button className="btn" disabled={usableIdeas === 0}>Plan from this campaign&apos;s ideas</button>
                  <p className="hint">{usableIdeas} idea{usableIdeas === 1 ? "" : "s"} ready. Posts are spread across the campaign&apos;s dates.</p>
                </form>
                <form action={createCampaignPost} className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
                  <input type="hidden" name="campaign_id" value={c.id} />
                  <div className="min-w-56 flex-1">
                    <label className="label" htmlFor="title">Or add one post by hand</label>
                    <input className="input" id="title" name="title" required minLength={3} maxLength={200} />
                  </div>
                  <div className="w-44">
                    <label className="label" htmlFor="pillar_post">Pillar</label>
                    <select className="input" id="pillar_post" name="pillar_id" defaultValue="">
                      <option value="">No pillar</option>
                      {pillars.map((p) => (
                        <option key={p.id} value={p.id}>{p.parent_id ? `— ${p.name}` : p.name}</option>
                      ))}
                    </select>
                  </div>
                  <button className="btn-secondary">Add post</button>
                </form>
              </div>
            )}
            {posts.length === 0 ? (
              <p className="hint card">No posts in this campaign yet.</p>
            ) : (
              <ul className="space-y-2">
                {posts.map((p) => (
                  <li key={p.id} className="card flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/content/${p.id}`} className="font-medium hover:underline">{p.title}</Link>
                    <span className="flex items-center gap-2">
                      {p.proposed_date && <span className="hint">{p.proposed_date}</span>}
                      <span className={`badge ${STATUS_TONE[p.status] ?? ""}`}>{STATUS_LABEL[p.status]}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">This campaign&apos;s research and ideas</h2>
            <p className="hint mb-4">
              Sources, news and ideas that belong only to this campaign. Brand-wide research is in Brand Brain.
            </p>
            <ResearchPanel
              sources={sources}
              items={items}
              ideas={ideas}
              pillars={pillars.map((p) => ({ id: p.id, name: p.name, parent_id: p.parent_id }))}
              back={path}
              campaignId={c.id}
              editable={editable}
            />
          </section>

          {editable && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">Campaign details</h2>
              <form action={updateCampaign} className="card space-y-4">
                <input type="hidden" name="id" value={c.id} />
                <CampaignFields campaign={c} pillars={pillars} />
                <div className="flex items-center justify-between">
                  <button className="btn">Save</button>
                </div>
              </form>
              <form action={deleteCampaign} className="mt-2">
                <input type="hidden" name="id" value={c.id} />
                <button className="text-sm font-medium text-danger">Delete campaign (posts are kept)</button>
              </form>
            </section>
          )}
        </div>

        <aside>
          <h2 className="mb-2 text-lg font-semibold">Media ({attached.length})</h2>
          <p className="hint mb-2">Taken from the Brand Brain media library.</p>
          <div className="card">
            {attached.length === 0 ? (
              <p className="hint">No media attached yet.</p>
            ) : (
              <ul className="mb-3 space-y-1">
                {attached.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate"><span className="badge mr-1">{ASSET_KIND_LABEL[a.kind]}</span>{a.title}</span>
                    {editable && (
                      <form action={detachAsset}>
                        <input type="hidden" name="campaign_id" value={c.id} />
                        <input type="hidden" name="asset_id" value={a.id} />
                        <button className="text-xs text-danger">Remove</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <details>
                <summary className="cursor-pointer text-sm font-medium">Add from the library ({library.length})</summary>
                {library.length === 0 ? (
                  <p className="hint mt-2">Everything is attached, or the library is empty. <Link href="/brain/media" className="text-accent">Open the library</Link>.</p>
                ) : (
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {library.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate"><span className="badge mr-1">{ASSET_KIND_LABEL[a.kind]}</span>{a.title}</span>
                        <form action={attachAsset}>
                          <input type="hidden" name="campaign_id" value={c.id} />
                          <input type="hidden" name="asset_id" value={a.id} />
                          <button className="text-xs font-medium text-accent">Add</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            )}
          </div>
          <Link href="/brain/media" className="btn-secondary mt-3 w-full">Open Brand Brain media</Link>
        </aside>
      </div>
    </div>
  );
}
