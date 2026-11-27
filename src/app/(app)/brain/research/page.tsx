import type { Metadata } from "next";
import { Pager } from "@/components/pager";
import { slicePage } from "@/lib/paging";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { ResearchPanel, type PanelIdea, type PanelItem, type PanelSource } from "@/components/research-panel";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Research" };

// Brand Brain research: the brand-wide pool. Campaign research lives on each campaign.
type Params = Record<string, string | string[] | undefined>;

export default async function BrandResearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const flash = { error: typeof params.error === "string" ? params.error : undefined, notice: typeof params.notice === "string" ? params.notice : undefined } as Awaited<FlashParams>;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const [sourcesR, pillarsR, ideasR] = await Promise.all([
    supabase.from("research_sources").select("*").eq("brand_id", brand.id).is("campaign_id", null).order("created_at"),
    supabase.from("content_pillars").select("id, name, parent_id").eq("brand_id", brand.id).order("sort_order"),
    supabase
      .from("ideas")
      .select("id, title, angle, origin, status, source_url, pillar_id, campaign_id")
      .eq("brand_id", brand.id)
      .is("campaign_id", null)
      .neq("status", "rejected")
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  const failed = sourcesR.error ?? pillarsR.error ?? ideasR.error;
  if (failed) throw new Error(failed.message);
  const sources = (sourcesR.data ?? []) as PanelSource[];
  const sourceIds = sources.map((s) => s.id);

  let items: PanelItem[] = [];
  if (sourceIds.length > 0) {
    const { data, error } = await supabase
      .from("research_items")
      .select("id, title, url, summary, published_at, source_id")
      .eq("brand_id", brand.id)
      .eq("dismissed", false)
      .in("source_id", sourceIds)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(400);
    if (error) throw new Error(error.message);
    items = (data ?? []) as PanelItem[];
  }

  const allIdeas = (ideasR.data ?? []) as PanelIdea[];
  const ideaPage = slicePage(allIdeas, params.ip);
  const radar = slicePage(items, params.rp);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: Research</h1>
      <BrainNav current="/brain/research" />
      <Flash {...flash} />
      <p className="hint mb-6">
        Brand-wide sources and ideas that any campaign can draw on. For research on one campaign, open that campaign.
      </p>
      <ResearchPanel
        sources={sources}
        items={radar.rows}
        itemsTotal={items.length}
        radarPager={<Pager page={radar.page} path="/brain/research" params={params} param="rp" hash="#radar" label="news items" />}
        ideas={ideaPage.rows}
        ideasTotal={allIdeas.length}
        ideasPager={<Pager page={ideaPage.page} path="/brain/research" params={params} param="ip" hash="#ideas" label="ideas" />}
        pillars={(pillarsR.data ?? []) as Pillar[]}
        back="/brain/research"
        campaignId={null}
        editable={canEdit(brand.role)}
      />
    </div>
  );
}
