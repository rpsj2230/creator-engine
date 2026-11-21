import type { Metadata } from "next";
import { addKnowledge, deleteKnowledge } from "@/app/actions";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Personal knowledge" };

const KINDS = [
  ["experience", "Experience"],
  ["opinion", "Opinion"],
  ["story", "Story"],
  ["fact", "Fact about me"],
  ["preference", "Preference"],
  ["boundary", "Boundary"],
] as const;

type Item = { id: string; kind: string; title: string; body: string; verified: boolean; created_at: string };

export default async function KnowledgePage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("personal_knowledge")
    .select("id, kind, title, body, verified, created_at")
    .eq("brand_id", brand.id)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const items = (data ?? []) as Item[];
  const editable = canEdit(brand.role);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: {brand.name}</h1>
      <BrainNav current="/brain/knowledge" />
      <Flash {...flash} />
      <p className="hint mb-4">
        Real experiences, opinions and boundaries that content may draw on. Content is never allowed to present a
        personal experience that is not recorded and verified here.
      </p>
      {editable && (
        <form action={addKnowledge} className="card mb-6 space-y-3">
          <h2 className="font-semibold">Add an item</h2>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <div>
              <label className="label" htmlFor="kind">Type</label>
              <select className="input" id="kind" name="kind">
                {KINDS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="title">Title</label>
              <input className="input" id="title" name="title" required minLength={3} maxLength={120} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="body">Details</label>
            <textarea className="input" id="body" name="body" rows={4} required minLength={10} maxLength={5000} />
          </div>
          <button className="btn">Add to library</button>
        </form>
      )}
      {items.length === 0 ? (
        <p className="hint">Nothing recorded yet.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="card">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{item.title}</h3>
                <span className="flex items-center gap-2">
                  <span className="badge">{KINDS.find(([value]) => value === item.kind)?.[1] ?? item.kind}</span>
                  <span className="badge">{item.verified ? "Verified by owner" : "Not yet verified"}</span>
                </span>
              </div>
              <p className="whitespace-pre-wrap text-sm">{item.body}</p>
              {editable && (
                <form action={deleteKnowledge} className="mt-3">
                  <input type="hidden" name="id" value={item.id} />
                  <button className="text-sm font-medium text-danger">Remove</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
