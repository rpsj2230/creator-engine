import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { attachAsset, createCampaignPost, deleteCampaign, detachAsset, updateCampaign } from "@/app/campaign-actions";
import { CampaignFields } from "@/components/campaign-form";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { ASSET_KIND_LABEL, CAMPAIGN_STATUS_LABEL, campaignColor, type Campaign, type MediaAsset } from "@/lib/campaigns/types";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/content/labels";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Campaign" };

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

  const [pillarsR, postsR, attachedR, libraryR] = await Promise.all([
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
    supabase.from("content_items").select("id, title, status, proposed_date").eq("campaign_id", id).order("proposed_date", { nullsFirst: false }),
    supabase.from("campaign_assets").select("asset_id, media_assets(id, kind, title)").eq("campaign_id", id),
    supabase.from("media_assets").select("id, kind, title").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(200),
  ]);
  const pillars = (pillarsR.data ?? []) as Pillar[];
  const posts = (postsR.data ?? []) as Post[];
  const attached = (attachedR.data ?? []).map((r) => (Array.isArray(r.media_assets) ? r.media_assets[0] : r.media_assets)).filter(Boolean) as Pick<MediaAsset, "id" | "kind" | "title">[];
  const attachedIds = new Set(attached.map((a) => a.id));
  const library = ((libraryR.data ?? []) as Pick<MediaAsset, "id" | "kind" | "title">[]).filter((a) => !attachedIds.has(a.id));
  const editable = canEdit(brand.role);
  const pillarSelect = (
    <select className="input" name="pillar_id" defaultValue={c.pillar_id ?? ""}>
      <option value="">No pillar</option>
      {pillars.map((p) => (
        <option key={p.id} value={p.id}>{p.parent_id ? `— ${p.name}` : p.name}</option>
      ))}
    </select>
  );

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
        <div className="space-y-6">
          <section>
            <h2 className="mb-2 text-lg font-semibold">Posts ({posts.length})</h2>
            {editable && (
              <form action={createCampaignPost} className="card mb-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="campaign_id" value={c.id} />
                <div className="min-w-56 flex-1">
                  <label className="label" htmlFor="title">New post title</label>
                  <input className="input" id="title" name="title" required minLength={3} maxLength={200} />
                </div>
                <div className="w-44">
                  <label className="label" htmlFor="pillar_id">Pillar</label>
                  {pillarSelect}
                </div>
                <button className="btn">Add post</button>
              </form>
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
          <div className="card">
            {attached.length === 0 ? (
              <p className="hint">No media attached. Add from your library below.</p>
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
                <summary className="cursor-pointer text-sm font-medium">Add from library ({library.length})</summary>
                {library.length === 0 ? (
                  <p className="hint mt-2">Everything is attached, or your <Link href="/library" className="text-accent">library</Link> is empty.</p>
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
          <Link href="/library" className="btn-secondary mt-3 w-full">Open media library</Link>
        </aside>
      </div>
    </div>
  );
}
