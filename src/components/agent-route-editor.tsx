"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { saveAgentRoute } from "@/app/ai-actions";

export type RouteModel = {
  id: string;
  label: string;
  family: string;
  tier: "fast" | "strong";
  provider: string;
};

// Lets the owner pin an explicit, ordered list of models to one agent: the
// default to run first, then up to nine fallbacks tried in turn when the model
// above fails or has used up its free quota. Empty = automatic tier routing.
export function AgentRouteEditor({ agentKey, models, initial }: { agentKey: string; models: RouteModel[]; initial: string[] }) {
  const byId = new Map(models.map((m) => [m.id, m]));
  const [chosen, setChosen] = useState<string[]>(initial.filter((id) => byId.has(id)));
  const [pick, setPick] = useState("");

  const available = models.filter((m) => !chosen.includes(m.id));
  const atMax = chosen.length >= 10;

  function add() {
    if (!pick || chosen.includes(pick) || atMax) return;
    setChosen([...chosen, pick]);
    setPick("");
  }
  function remove(id: string) {
    setChosen(chosen.filter((x) => x !== id));
  }
  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= chosen.length) return;
    const next = [...chosen];
    [next[i], next[j]] = [next[j], next[i]];
    setChosen(next);
  }

  const iconBtn =
    "inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface text-muted transition hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-30";

  return (
    <form action={saveAgentRoute} className="mt-4 rounded-lg border border-border bg-bg/40 p-3">
      <input type="hidden" name="key" value={agentKey} />
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-semibold">Model routing</span>
        <span className="hint">{chosen.length}/10</span>
      </div>
      <p className="hint mb-3">
        Choose the exact models this agent runs, in order. The first (★) is the default; if it fails or its free quota is
        used up, the next is tried, and so on. Leave empty to use automatic tier-based routing.
      </p>

      {chosen.length === 0 ? (
        <p className="hint mb-3 italic">No models pinned — this agent uses automatic routing.</p>
      ) : (
        <ol className="mb-3 space-y-1.5">
          {chosen.map((id, i) => {
            const m = byId.get(id)!;
            return (
              <li key={id} className="flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5">
                <input type="hidden" name="model_ids" value={id} />
                <span className="w-5 shrink-0 text-center text-xs font-semibold text-muted" title={i === 0 ? "Default" : `Fallback ${i}`}>
                  {i === 0 ? "★" : i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  <span className="font-medium">{m.label}</span>
                  <span className="hint ml-2">
                    {m.provider} · {m.family} · {m.tier === "strong" ? "strong" : "fast"}
                  </span>
                </span>
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={iconBtn} aria-label="Move up">
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === chosen.length - 1} className={iconBtn} aria-label="Move down">
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => remove(id)} className={`${iconBtn} hover:text-danger`} aria-label="Remove">
                  <X className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {models.length === 0 ? (
        <p className="hint mb-3">No enabled models yet. Add a provider, sync its models, and enable a few first.</p>
      ) : atMax ? (
        <p className="hint mb-3">Maximum of 10 models reached. Remove one to add another.</p>
      ) : available.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`add_${agentKey}`}>Add a model</label>
          <select id={`add_${agentKey}`} className="input h-9 max-w-xs py-1.5" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add a model…</option>
            {available.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.provider} ({m.tier === "strong" ? "strong" : "fast"})
              </option>
            ))}
          </select>
          <button type="button" onClick={add} disabled={!pick} className="btn-secondary min-h-9 px-3 disabled:opacity-40">
            Add
          </button>
        </div>
      ) : null}

      <button className="btn-secondary">Save routing</button>
    </form>
  );
}
