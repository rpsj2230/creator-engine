import type { Metadata } from "next";
import Link from "@/components/app-link";
import { createCampaign } from "@/app/campaign-actions";
import { CampaignFields } from "@/components/campaign-form";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "New campaign" };

export default async function NewCampaignPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data } = await supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order");
  const pillars = (data ?? []) as Pillar[];
  return (
    <div className="max-w-2xl">
      <Link href="/campaigns" className="hint">← Campaigns</Link>
      <h1 className="mb-4 mt-2 text-2xl font-bold">New campaign</h1>
      <Flash {...flash} />
      <form action={createCampaign} className="card space-y-4">
        <CampaignFields pillars={pillars} />
        <button className="btn">Create campaign</button>
      </form>
    </div>
  );
}
