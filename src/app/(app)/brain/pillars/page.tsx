import type { Metadata } from "next";
import { savePillarShares } from "@/app/actions";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { PROVENANCE_LABEL, type Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Content pillars" };

export default async function PillarsPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("content_pillars")
    .select("*")
    .eq("brand_id", brand.id)
    .order("sort_order");
  if (error) throw new Error(error.message);
  const pillars = (data ?? []) as Pillar[];
  const top = pillars.filter((p) => !p.parent_id);
  const editable = canEdit(brand.role);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: {brand.name}</h1>
      <BrainNav current="/brain/pillars" />
      <Flash {...flash} />
      {top.length === 0 ? (
        <div className="card">
          <h2 className="text-lg font-semibold">No content pillars yet</h2>
          <p className="hint mt-1">
            This brand started blank. Pillar creation from your discovery answers arrives with the strategy agents in
            the next build phase.
          </p>
        </div>
      ) : (
        <form action={savePillarShares} className="space-y-4">
          <p className="hint">
            Shares are the approved portion of total content. Top-level pillars must add up to 100%, and sub-pillars
            must add up to their parent.
          </p>
          {top.map((pillar) => (
            <fieldset key={pillar.id} className="card" disabled={!editable}>
              <legend className="sr-only">{pillar.name}</legend>
              <PillarRow pillar={pillar} strong />
              {pillar.description && <p className="hint mb-2">{pillar.description}</p>}
              <div className="mt-2 space-y-2 border-l border-border pl-4">
                {pillars
                  .filter((p) => p.parent_id === pillar.id)
                  .map((child) => (
                    <PillarRow key={child.id} pillar={child} />
                  ))}
              </div>
            </fieldset>
          ))}
          {editable && <button className="btn">Save shares</button>}
          {brand.role !== "owner" && editable && (
            <p className="hint">Your changes are saved as proposals until the owner approves them.</p>
          )}
        </form>
      )}
    </div>
  );
}

function PillarRow({ pillar, strong = false }: { pillar: Pillar; strong?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={`share_${pillar.id}`} className={strong ? "font-semibold" : "text-sm"}>
        {pillar.name}
        {pillar.status !== "approved" && <span className="badge ml-2">{PROVENANCE_LABEL[pillar.provenance]}</span>}
      </label>
      <span className="flex items-center gap-1">
        <input
          className="input w-24 text-right"
          id={`share_${pillar.id}`}
          name={`share_${pillar.id}`}
          type="number"
          min={0}
          max={100}
          step="0.5"
          defaultValue={Number(pillar.target_share)}
        />
        <span className="text-sm text-muted">%</span>
      </span>
    </div>
  );
}
