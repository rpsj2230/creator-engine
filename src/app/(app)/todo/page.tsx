import type { Metadata } from "next";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { readOwnerTodos } from "@/lib/owner-todos";
import { TodoButtons } from "@/components/post-row-actions";
import { QUALITY_ROADMAP, type OwnerTodo, type RoadmapItem } from "@/lib/owner-todos-core";

export const metadata: Metadata = { title: "To-do and quality plan" };

// Two lists in one place: what only the owner can set up (each checked by the
// app and ticked off by itself), and the plan for raising the quality of the
// posts (what is built, what is being built, what comes next).

const STATE: Record<OwnerTodo["state"], { label: string; tone: string }> = {
  todo: { label: "To do", tone: "border-warn text-warn" },
  done: { label: "Done ✓", tone: "border-ok text-ok" },
  optional: { label: "Optional", tone: "" },
  skipped: { label: "Skipped", tone: "" },
};

const STATUS: Record<RoadmapItem["status"], { label: string; tone: string }> = {
  done: { label: "Done ✓", tone: "border-ok text-ok" },
  building: { label: "Being built", tone: "border-accent text-accent" },
  "needs-you": { label: "Needs your to-do", tone: "border-warn text-warn" },
  next: { label: "Next", tone: "" },
};

export default async function TodoPage() {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const todos = brand.role === "owner" ? await readOwnerTodos(supabase, brand.id) : [];
  const order = { todo: 0, optional: 1, skipped: 2, done: 3 } as const;
  const sorted = [...todos].sort((a, b) => order[a.state] - order[b.state] || (a.priority === "high" ? -1 : 1));

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-2xl font-bold">To-do and quality plan</h1>
      <p className="hint mb-6">What only you can set up, checked by the app and ticked off by itself, and the plan for raising the quality of every post.</p>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Your to-do</h2>
        {sorted.length === 0 && <p className="card hint">Only the brand owner sees the setup list.</p>}
        <ol className="space-y-3">
          {sorted.map((t) => (
            <li key={t.id} id={t.id} className="card scroll-mt-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 flex-1 font-semibold">{t.title}</h3>
                <span className={`badge ${STATE[t.state].tone}`}>{t.state === "todo" && t.optional ? "To do (added by you)" : t.markedDone ? "Done (marked by you)" : STATE[t.state].label}</span>
                <TodoButtons id={t.id} state={t.state} optional={t.optional} checkable={t.checkable} markedDone={t.markedDone} />
              </div>
              <p className="hint mt-1">{t.why}</p>
              {t.detail && <p className="mt-1 text-sm">{t.detail}</p>}
              {t.state !== "done" && (
                <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
                  {t.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              )}
              {(t.notes ?? []).map((note) => (
                <details key={note.title} className="mt-3 rounded-lg border border-border px-3 py-2 text-sm" open={t.state !== "done"}>
                  <summary className="cursor-pointer font-medium">{note.title}</summary>
                  {note.intro && <p className="mt-2">{note.intro}</p>}
                  {note.table && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full border-collapse text-left">
                        <thead>
                          <tr className="border-b border-border">
                            {note.table.head.map((h) => (
                              <th key={h} className="py-1.5 pr-3 font-semibold">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {note.table.rows.map(([where, answer]) => (
                            <tr key={where} className="border-b border-border align-top last:border-0">
                              <td className="py-1.5 pr-3 font-medium">{where}</td>
                              <td className="py-1.5 pr-3">{answer}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {(note.after ?? []).map((line) => (
                    <p key={line} className="mt-2">{line}</p>
                  ))}
                </details>
              ))}
              {t.state !== "done" && t.link && (
                <a href={t.link.href} className="btn mt-3 inline-flex min-h-9 items-center px-3">
                  {t.link.label}
                </a>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold">Quality plan</h2>
        <p className="hint mb-3">What makes the videos and posts better, in order. It is updated as each part is built.</p>
        <ul className="space-y-2">
          {QUALITY_ROADMAP.map((item) => (
            <li key={item.title} className="card flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.title}</p>
                <p className="hint mt-0.5">{item.detail}</p>
              </div>
              <span className={`badge ${STATUS[item.status].tone}`}>{STATUS[item.status].label}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
