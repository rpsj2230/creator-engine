import type { StageCount } from "@/lib/campaigns/overview";

// A campaign's posts by point in the flow, as small counts ("3 Awaiting
// approval · 5 Published"). Only the points that have posts are shown.
export function CampaignStages({ counts, total, published, target, compact = false }: { counts: StageCount[]; total: number; published: number; target?: number | null; compact?: boolean }) {
  const goal = Math.max(total, target ?? 0);
  const pct = goal > 0 ? Math.round((published / goal) * 100) : 0;
  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <div className="flex items-center gap-2 text-xs text-muted">
        <span className="whitespace-nowrap">
          <span className="font-semibold text-text">{published}</span> of {goal} published
        </span>
        <span className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <span className="block h-1.5 rounded-full bg-ok" style={{ width: `${pct}%` }} />
        </span>
        {target && total < target ? <span className="whitespace-nowrap">{target - total} still to plan</span> : null}
      </div>
      {total === 0 ? (
        <p className="hint text-xs">No posts yet.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {counts
            .filter((c) => c.count > 0)
            .map((c) => (
              <li key={c.key} className={`badge text-xs ${c.tone}`}>
                <span className="mr-1 font-semibold">{c.count}</span>
                {c.label}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
