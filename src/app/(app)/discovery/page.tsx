import type { Metadata } from "next";
import Link from "@/components/app-link";
import { getActiveBrand } from "@/lib/brand";
import { loadDiscovery } from "@/lib/discovery";
import { Flash, type FlashParams } from "@/components/flash";

export const metadata: Metadata = { title: "Brand Discovery" };

export default async function DiscoveryPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const { stages } = await loadDiscovery(brand.id);
  const total = stages.reduce((sum, s) => sum + s.total, 0);
  const answered = stages.reduce((sum, s) => sum + s.answered, 0);

  return (
    <div>
      <h1 className="text-2xl font-bold">Brand Discovery</h1>
      <p className="hint mb-6 mt-1">
        {answered} of {total} questions answered for {brand.name}. Work through one stage at a time; skip anything and
        return later.
      </p>
      <Flash {...flash} />
      <ol className="space-y-3">
        {stages.map((stage) => {
          const open = stage.total - stage.answered;
          return (
            <li key={stage.order} className="card flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">{stage.order}. {stage.name}</h2>
                <p className="hint">
                  {stage.answered} of {stage.total} answered
                  {stage.skipped > 0 ? `, ${stage.skipped} skipped` : ""}
                </p>
              </div>
              <Link href={`/discovery/${stage.order}`} className={open === 0 ? "btn-secondary" : "btn"}>
                {stage.answered === 0 && stage.skipped === 0 ? "Start" : open === 0 ? "Review" : "Continue"}
              </Link>
            </li>
          );
        })}
      </ol>
      <div className="card mt-6">
        <h2 className="font-semibold">Next step</h2>
        <p className="hint mb-3 mt-1">
          When you have answered enough, generate a Brand Constitution proposal. Unanswered questions are listed as open
          items, never filled with guesses.
        </p>
        <Link href="/brain" className="btn-secondary">Go to Brand Brain</Link>
      </div>
    </div>
  );
}
