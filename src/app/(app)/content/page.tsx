import type { Metadata } from "next";
import Link from "next/link";
import { approveContent, planMonthAction } from "@/app/content-actions";
import { Flash } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { FORMAT_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/content/labels";
import { createClient } from "@/lib/supabase/server";
import type { Pillar } from "@/lib/types";

export const metadata: Metadata = { title: "Content and approval" };
export const maxDuration = 300;

type Item = {
  id: string;
  title: string;
  status: string;
  format: string;
  pillar_id: string | null;
  proposed_date: string | null;
  quality_score: number | null;
  quality_blocked: boolean;
};

function shift(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string; month?: string }>;
}) {
  const params = await searchParams;
  const now = new Date();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month ?? "")
    ? params.month!
    : `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const [monthR, undatedR, pillarsR] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, title, status, format, pillar_id, proposed_date, quality_score, quality_blocked")
      .eq("brand_id", brand.id)
      .gte("proposed_date", `${month}-01`)
      .lte("proposed_date", `${month}-${lastDay}`)
      .order("proposed_date"),
    supabase
      .from("content_items")
      .select("id, title, status, format, pillar_id, proposed_date, quality_score, quality_blocked")
      .eq("brand_id", brand.id)
      .is("proposed_date", null)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
  ]);
  const failed = monthR.error ?? undatedR.error ?? pillarsR.error;
  if (failed) throw new Error(failed.message);
  const items = (monthR.data ?? []) as Item[];
  const undated = (undatedR.data ?? []) as Item[];
  const pillars = (pillarsR.data ?? []) as Pillar[];
  const top = pillars.filter((p) => !p.parent_id && p.status === "approved");
  const topOf = (id: string | null) => {
    const pillar = pillars.find((p) => p.id === id);
    return pillar ? (pillar.parent_id ?? pillar.id) : null;
  };
  const pillarName = (id: string | null) => pillars.find((p) => p.id === id)?.name ?? "No pillar";
  const counted = items.filter((i) => i.status !== "rejected");
  const awaiting = [...items, ...undated].filter((i) => i.status === "ready_for_approval");
  const editable = canEdit(brand.role);
  const monthLabel = new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString("en-SG", { month: "long", year: "numeric", timeZone: "UTC" });

  const row = (item: Item, selectable: boolean) => (
    <li key={item.id} className="card flex flex-wrap items-center gap-3">
      {selectable && <input type="checkbox" name="ids" value={item.id} aria-label={`Select ${item.title}`} />}
      <div className="min-w-0 flex-1">
        <Link href={`/content/${item.id}`} className="font-semibold hover:underline">{item.title}</Link>
        <p className="hint mt-1">
          {item.proposed_date ? new Date(`${item.proposed_date}T00:00:00Z`).toLocaleDateString("en-SG", { day: "numeric", month: "short", weekday: "short", timeZone: "UTC" }) : "No date"} ·{" "}
          {pillarName(item.pillar_id)} · {FORMAT_LABEL[item.format]}
        </p>
      </div>
      <span className="flex items-center gap-2">
        {item.quality_score !== null && <span className="badge">{item.quality_score}/100</span>}
        {item.quality_blocked && <span className="badge border-danger text-danger">Blocking issue</span>}
        <span className={`badge ${STATUS_TONE[item.status] ?? ""}`}>{STATUS_LABEL[item.status]}</span>
      </span>
    </li>
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Content: {monthLabel}</h1>
        <div className="flex gap-2">
          <Link href={`/content?month=${shift(month, -1)}`} className="btn-secondary">← Previous</Link>
          <Link href={`/content?month=${shift(month, 1)}`} className="btn-secondary">Next →</Link>
        </div>
      </div>
      <Flash error={params.error} notice={params.notice} />

      <section className="card mb-6">
        <h2 className="mb-3 font-semibold">Content mix this month ({counted.length} pieces)</h2>
        {top.length === 0 ? (
          <p className="hint">Approve the Brand Constitution to set the target mix.</p>
        ) : (
          <ul className="space-y-3">
            {top.map((pillar) => {
              const n = counted.filter((i) => topOf(i.pillar_id) === pillar.id).length;
              const actual = counted.length === 0 ? 0 : Math.round((n / counted.length) * 100);
              return (
                <li key={pillar.id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span>{pillar.name}</span>
                    <span>
                      <span className="font-semibold">{actual}% planned</span> <span className="text-muted">· target {Number(pillar.target_share)}%</span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-bg">
                    <div className="h-2 rounded-full bg-accent" style={{ width: `${actual}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editable && counted.length === 0 && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">Plan this month</h2>
          <form action={planMonthAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="month" value={month} />
            <div>
              <label className="label" htmlFor="count">Number of pieces</label>
              <input className="input w-32" id="count" name="count" type="number" min={1} max={60} defaultValue={20} />
            </div>
            <button className="btn">Plan from the idea library</button>
          </form>
          <p className="hint mt-2">
            Pieces are split across the approved pillars by their target shares and spread over the month. Only real
            ideas are used; if a pillar has too few, you are told instead of getting filler.
          </p>
        </section>
      )}

      {awaiting.length > 0 && brand.role === "owner" && (
        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold">Awaiting your approval ({awaiting.length})</h2>
          <form action={approveContent}>
            <input type="hidden" name="back" value={`/content?month=${month}`} />
            <ul className="mb-3 space-y-2">{awaiting.map((item) => row(item, true))}</ul>
            <button className="btn">Approve selected</button>
            <p className="hint mt-2">Approval locks the wording. Any later change to the words needs approval again.</p>
          </form>
        </section>
      )}

      <section className="mb-8">
        <h2 className="mb-2 text-lg font-semibold">Calendar</h2>
        {items.length === 0 ? <p className="hint card">Nothing planned for {monthLabel}.</p> : <ul className="space-y-2">{items.map((item) => row(item, false))}</ul>}
      </section>

      {undated.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Without a date ({undated.length})</h2>
          <ul className="space-y-2">{undated.map((item) => row(item, false))}</ul>
        </section>
      )}
    </div>
  );
}
