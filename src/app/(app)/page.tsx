import Link from "next/link";
import { getActiveBrand } from "@/lib/brand";
import { loadDiscovery } from "@/lib/discovery";
import { createClient } from "@/lib/supabase/server";
import type { Pillar } from "@/lib/types";

export default async function DashboardPage() {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const [{ stages }, documents, pillarsResult, knowledge] = await Promise.all([
    loadDiscovery(brand.id),
    supabase.from("brand_documents").select("version, status").eq("brand_id", brand.id).eq("kind", "constitution"),
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id).order("sort_order"),
    supabase.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id),
  ]);
  const total = stages.reduce((sum, s) => sum + s.total, 0);
  const answered = stages.reduce((sum, s) => sum + s.answered, 0);
  const docs = documents.data ?? [];
  const approved = docs.find((d) => d.status === "approved");
  const pending = docs.find((d) => d.status === "draft" || d.status === "proposed");
  const pillars = ((pillarsResult.data ?? []) as Pillar[]).filter((p) => !p.parent_id);

  const nextStep = pending
    ? { text: "Review and approve the Brand Constitution proposal.", href: "/brain", label: "Review proposal" }
    : approved
      ? null
      : answered < total
        ? { text: "Continue Brand Discovery so a Brand Constitution can be proposed.", href: "/discovery", label: "Continue discovery" }
        : { text: "Generate the Brand Constitution proposal from your answers.", href: "/brain", label: "Go to Brand Brain" };

  return (
    <div>
      <h1 className="text-2xl font-bold">{brand.name}</h1>
      {brand.description && <p className="hint mt-1">{brand.description}</p>}

      {nextStep && (
        <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 border-accent">
          <div>
            <h2 className="font-semibold">Next step</h2>
            <p className="text-sm">{nextStep.text}</p>
          </div>
          <Link href={nextStep.href} className="btn">{nextStep.label}</Link>
        </div>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="card">
          <p className="hint">Brand Discovery</p>
          <p className="mt-1 text-2xl font-bold">{answered} / {total}</p>
          <p className="hint">questions answered</p>
        </div>
        <div className="card">
          <p className="hint">Brand Constitution</p>
          <p className="mt-1 text-2xl font-bold">
            {approved ? `Version ${approved.version}` : pending ? "Proposed" : "Not started"}
          </p>
          <p className="hint">{approved ? "approved and active" : pending ? "awaiting approval" : "no version yet"}</p>
        </div>
        <div className="card">
          <p className="hint">Personal knowledge</p>
          <p className="mt-1 text-2xl font-bold">{knowledge.count ?? 0}</p>
          <p className="hint">items recorded</p>
        </div>
      </div>

      <section className="card mt-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">Target content mix</h2>
          <Link href="/brain/pillars" className="text-sm font-semibold text-accent">Edit</Link>
        </div>
        {pillars.length === 0 ? (
          <p className="hint">No content pillars defined yet.</p>
        ) : (
          <ul className="space-y-3">
            {pillars.map((pillar) => (
              <li key={pillar.id}>
                <div className="mb-1 flex justify-between gap-2 text-sm">
                  <span>
                    {pillar.name}
                    {pillar.status !== "approved" && <span className="badge ml-2">Awaiting approval</span>}
                  </span>
                  <span className="font-semibold">{Number(pillar.target_share)}%</span>
                </div>
                <div className="h-2 rounded-full bg-bg">
                  <div className="h-2 rounded-full bg-accent" style={{ width: `${Number(pillar.target_share)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card mt-6">
        <h2 className="font-semibold">Build status</h2>
        <p className="mt-1 text-sm">
          Available now: brands, Brand Discovery, Brand Brain, research sources and idea library, monthly content planning, the AI write-and-review loop, the Approval Centre, AI gateway and agent team, notifications. Images and video,
          publishing, analytics and monetisation are added in later phases and are not shown until they work.
        </p>
      </section>
    </div>
  );
}
