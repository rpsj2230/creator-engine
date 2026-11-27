import type { Metadata } from "next";
import { Pager } from "@/components/pager";
import { pageOf } from "@/lib/paging";
import { BrainNav } from "@/components/brain-nav";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Change history" };

type Change = {
  id: number;
  entity_type: string;
  field: string | null;
  previous_value: unknown;
  new_value: unknown;
  source: string;
  reason: string | null;
  approval_status: string;
  created_at: string;
};

function show(value: unknown) {
  if (value === null || value === undefined) return "none";
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== "id")
      .map(([key, v]) => `${key}: ${String(v)}`)
      .join(", ");
  }
  return String(value);
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  // One page at a time from the database, newest first.
  const { count } = await supabase.from("memory_changes").select("id", { count: "exact", head: true }).eq("brand_id", brand.id);
  const page = pageOf(params.page, count ?? 0);
  const { data, error } = await supabase
    .from("memory_changes")
    .select("id, entity_type, field, previous_value, new_value, source, reason, approval_status, created_at")
    .eq("brand_id", brand.id)
    .order("created_at", { ascending: false })
    .range(page.from, page.from + page.size - 1);
  if (error) throw new Error(error.message);
  const changes = (data ?? []) as Change[];

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: {brand.name}</h1>
      <BrainNav current="/brain/history" />
      <p className="hint mb-4">Every change to approved brand memory, with what changed, why and who approved it.</p>
      {changes.length === 0 ? (
        <p className="hint">No changes recorded yet.</p>
      ) : (
        <ul className="space-y-2">
          {changes.map((change) => (
            <li key={change.id} className="card text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {change.entity_type.replace(/[_:]/g, " ")}
                  {change.field ? `: ${change.field.replace(/_/g, " ")}` : ""}
                </span>
                <span className="hint">
                  {new Date(change.created_at).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" })}
                </span>
              </div>
              <p className="mt-1">
                <span className="text-muted">From</span> {show(change.previous_value)}{" "}
                <span className="text-muted">to</span> {show(change.new_value)}
              </p>
              <p className="hint mt-1">
                Source: {change.source.replace(/_/g, " ")} · Status: {change.approval_status}
                {change.reason ? ` · Reason: ${change.reason}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} path="/brain/history" params={params} label="changes" />
    </div>
  );
}
