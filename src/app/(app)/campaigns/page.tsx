import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Flash, type FlashParams } from "@/components/flash";
import { CampaignProposals } from "@/components/campaign-proposals";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { CAMPAIGN_STATUS_LABEL, campaignColor, type Campaign } from "@/lib/campaigns/types";

export const metadata: Metadata = { title: "Campaigns" };
// "Ask AI for new suggestions" keeps working after the page has answered.
export const maxDuration = 300;

export default async function CampaignsPage({ searchParams }: { searchParams: FlashParams }) {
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

  const counts = new Map<string, number>();
  if (campaigns.length > 0) {
    const { data: rows } = await supabase.from("content_items").select("campaign_id").eq("brand_id", brand.id).not("campaign_id", "is", null);
    for (const r of rows ?? []) counts.set(r.campaign_id as string, (counts.get(r.campaign_id as string) ?? 0) + 1);
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Campaigns</h1>
        {canEdit(brand.role) && (
          <Link href="/campaigns/new" className="btn"><Plus className="h-4 w-4" /> New campaign</Link>
        )}
      </div>
      <p className="hint mb-4">
        A campaign is a theme for a run of posts, for example “Automation basics for busy professionals” over three weeks. Here the AI
        suggests campaigns from your Brand Brain, recent research and what you have already posted. When you accept one, its posts are
        put on dates in <Link href="/content" className="font-medium text-accent">Posts</Link> and start being written. You do not plan
        individual posts on this page.
      </p>
      <Flash {...flash} />
      <CampaignProposals />
      {campaigns.length === 0 ? (
        <p className="hint card">No campaigns yet. Create your first one to start producing posts around a theme.</p>
      ) : (
        <>
        <p className="hint mb-2">Each campaign has its own colour (the dot). Its posts carry the same colour on the Posts calendar, so you can tell them apart. Change it in the campaign&apos;s settings.</p>
        <ul className="grid gap-4 sm:grid-cols-2">
          {campaigns.map((c) => (
            <li key={c.id} className="card">
              <Link href={`/campaigns/${c.id}`} className="block">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: campaignColor(c) }} title="This campaign's colour: its posts carry it on the Posts calendar" />
                  <h2 className="font-semibold hover:underline">{c.name}</h2>
                  <span className="badge ml-auto">{CAMPAIGN_STATUS_LABEL[c.status]}</span>
                </div>
                {c.objective && <p className="hint mt-1 line-clamp-2">{c.objective}</p>}
                <p className="hint mt-2">
                  {counts.get(c.id) ?? 0} posts
                  {c.target_count ? ` of ${c.target_count} planned` : ""}
                  {c.starts_on ? ` · from ${c.starts_on}` : ""}
                  {c.ends_on ? ` to ${c.ends_on}` : ""}
                </p>
              </Link>
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}
