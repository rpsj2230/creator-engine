import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Schedule" };

type Post = { id: string; title: string; status: string; proposed_date: string | null };

const STATUS_DOT: Record<string, string> = {
  draft: "bg-muted",
  in_review: "bg-amber-500",
  needs_revision: "bg-amber-500",
  ready_for_approval: "bg-sky-500",
  approved: "bg-emerald-500",
  published: "bg-violet-500",
  rejected: "bg-rose-500",
};

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? (sp.month as string) : new Date().toISOString().slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));

  const { data } = await supabase
    .from("content_items")
    .select("id, title, status, proposed_date")
    .eq("brand_id", brand.id)
    .gte("proposed_date", start.toISOString().slice(0, 10))
    .lt("proposed_date", end.toISOString().slice(0, 10))
    .order("proposed_date", { ascending: true });

  const byDate = new Map<string, Post[]>();
  for (const p of (data ?? []) as Post[]) {
    if (!p.proposed_date) continue;
    const key = String(p.proposed_date).slice(0, 10);
    const arr = byDate.get(key) ?? [];
    arr.push(p);
    byDate.set(key, arr);
  }

  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstDow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday = 0
  const cells: ({ day: number; key: string } | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, key: `${month}-${String(d).padStart(2, "0")}` });
  while (cells.length % 7 !== 0) cells.push(null);

  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const label = start.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`/schedule?month=${prev}`} className="btn-secondary min-h-9 px-2.5" aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <h1 className="min-w-44 text-center text-xl font-bold">{label}</h1>
          <Link href={`/schedule?month=${next}`} className="btn-secondary min-h-9 px-2.5" aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
        <a href={`/api/export/schedule?month=${month}`} className="btn-secondary min-h-9 px-3">
          <Download className="h-4 w-4" /> Download month (CSV)
        </a>
      </div>
      <p className="hint mb-3">One shared calendar for every campaign. Each post links to its editor; download the CSV to plan or bulk-schedule in each platform&apos;s own tools.</p>

      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border text-sm">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="bg-surface px-2 py-1.5 text-center text-xs font-semibold text-muted">{d}</div>
        ))}
        {cells.map((cell, i) => (
          <div key={i} className={`min-h-24 bg-surface p-1.5 ${cell?.key === today ? "ring-1 ring-inset ring-accent" : ""}`}>
            {cell && (
              <>
                <div className="mb-1 text-right text-xs text-muted">{cell.day}</div>
                <div className="space-y-1">
                  {(byDate.get(cell.key) ?? []).map((p) => (
                    <Link
                      key={p.id}
                      href={`/content/${p.id}`}
                      className="flex items-center gap-1 rounded bg-surface-2 px-1.5 py-1 text-xs hover:bg-border"
                      title={`${p.title} — ${p.status.replace(/_/g, " ")}`}
                    >
                      <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[p.status] ?? "bg-muted"}`} />
                      <span className="truncate">{p.title}</span>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
        {Object.entries({ ready_for_approval: "Ready", approved: "Approved", published: "Published", needs_revision: "Revising" }).map(([k, v]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${STATUS_DOT[k]}`} /> {v}
          </span>
        ))}
      </div>
    </div>
  );
}
