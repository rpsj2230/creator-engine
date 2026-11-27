"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUp, GripVertical, X } from "lucide-react";
import { saveAgentRoute } from "@/app/ai-actions";
import { automaticModels, MAX_PINNED, paidNote, type RouteModel } from "@/lib/ai/route-view";

export type { RouteModel };

// Shows the models one agent runs, in order. The owner can put any of them in
// an order of their own (the first is the default); every other switched-on
// model is tried by itself after that list, so a model switched on later, from
// any provider, takes part without being added by hand.
export function AgentRouteEditor({ agentKey, agentTier, models, initial, budgetUsd }: { agentKey: string; agentTier: "fast" | "strong"; models: RouteModel[]; initial: string[]; budgetUsd: number }) {
  const byId = new Map(models.map((m) => [m.id, m]));
  const saved = initial.filter((id) => byId.has(id));
  const [chosen, setChosen] = useState<string[]>(saved);
  const [dragging, setDragging] = useState<number | null>(null);
  const changed = chosen.join("|") !== saved.join("|");

  const automatic = automaticModels(models, chosen, agentTier);
  const atMax = chosen.length >= MAX_PINNED;
  const note = paidNote(models, budgetUsd);

  function pin(id: string, first = false) {
    if (chosen.includes(id) || atMax) return;
    setChosen(first ? [id, ...chosen] : [...chosen, id]);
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
  // Moves one model to another place in the order (dragging, or "to the top").
  function place(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= chosen.length || to >= chosen.length) return;
    const next = [...chosen];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    setChosen(next);
  }
  // Every automatic model joins the order as it now stands, to be arranged.
  function pinAll() {
    const room = MAX_PINNED - chosen.length;
    setChosen([...chosen, ...automatic.map(({ model }) => model.id).filter((id) => !chosen.includes(id)).slice(0, Math.max(0, room))]);
  }

  const iconBtn =
    "inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface text-muted transition hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-30";
  const about = (m: RouteModel) => (
    <span className="hint ml-2">
      {m.provider} · {m.family} · {m.tier === "strong" ? "strong" : "fast"}
      {m.paid && <span className="badge ml-2 border-warn text-warn">paid</span>}
    </span>
  );

  return (
    <form action={saveAgentRoute} className="mt-4 rounded-lg border border-border bg-bg/40 p-3">
      <input type="hidden" name="key" value={agentKey} />
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-semibold">Model routing</span>
        <span className="hint">
          {chosen.length} in your order · {automatic.length} automatic
        </span>
      </div>
      <p className="hint mb-3">
        The models this agent runs, in order. The first (★) is the default; if it fails or its free quota is used up, the next is
        tried, and so on. After your own order, every other model you have switched on is tried automatically, so a model you switch
        on later, from any provider, joins by itself. Models that answered recently are tried before ones that have been failing.
      </p>

      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Your order{chosen.length > 1 ? " · drag a model, or use the arrows, to change it" : ""}</p>
      {chosen.length === 0 ? (
        <p className="hint mb-3 italic">Nothing in an order of your own: this agent uses the automatic order below.</p>
      ) : (
        <ol className="mb-3 space-y-1.5">
          {chosen.map((id, i) => {
            const m = byId.get(id)!;
            return (
              <li
                key={id}
                draggable
                onDragStart={(event) => {
                  setDragging(i);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (dragging === null) return;
                  event.preventDefault();
                  if (dragging !== i) {
                    place(dragging, i);
                    setDragging(i);
                  }
                }}
                onDragEnd={() => setDragging(null)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(null);
                }}
                className={`flex items-center gap-2 rounded-md border bg-surface px-2.5 py-1.5 ${dragging === i ? "border-accent opacity-70" : "border-border"}`}
              >
                <input type="hidden" name="model_ids" value={id} />
                <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted" aria-hidden="true" />
                <span className="w-5 shrink-0 text-center text-xs font-semibold text-muted" title={i === 0 ? "Default" : `Fallback ${i}`}>
                  {i === 0 ? "★" : i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  <span className="font-medium">{m.label}</span>
                  {about(m)}
                </span>
                <button type="button" onClick={() => place(i, 0)} disabled={i === 0} className={iconBtn} aria-label={`Make ${m.label} first`} title="Make it first">
                  <ChevronsUp className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={iconBtn} aria-label={`Move ${m.label} up`}>
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === chosen.length - 1} className={iconBtn} aria-label={`Move ${m.label} down`}>
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => remove(id)} className={`${iconBtn} hover:text-danger`} aria-label={`Take ${m.label} out of your order`}>
                  <X className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Tried automatically{chosen.length > 0 ? ", after your order" : ""}</p>
        {automatic.length > 0 && !atMax && (
          <button type="button" onClick={pinAll} className="btn-secondary min-h-7 px-2 text-xs">
            Add all to my order, to arrange them
          </button>
        )}
      </div>
      {models.length === 0 ? (
        <p className="hint mb-3">No models are switched on yet. Add a provider, load its models, and switch a few on first.</p>
      ) : automatic.length === 0 ? (
        <p className="hint mb-3 italic">Every switched-on model is already in your order.</p>
      ) : (
        <ul className="mb-3 space-y-1.5">
          {automatic.map(({ model: m, lastResort }) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm">
                <span className="font-medium">{m.label}</span>
                {about(m)}
                {lastResort === "weaker" && <span className="hint ml-2">· {chosen.length > 0 ? "last resort (a quicker, weaker model)" : "only for work that may use a weaker model"}</span>}
                {lastResort === "stronger" && <span className="hint ml-2">· last resort (a strong model, kept for when the quick ones fail)</span>}
              </span>
              <button type="button" onClick={() => pin(m.id, true)} disabled={atMax} className="btn-secondary min-h-7 px-2 text-xs disabled:opacity-40">
                Make it first
              </button>
              <button type="button" onClick={() => pin(m.id)} disabled={atMax} className="btn-secondary min-h-7 px-2 text-xs disabled:opacity-40">
                Add to my order
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="hint mb-3">{note}</p>}
      {atMax && <p className="hint mb-3">Your order holds {MAX_PINNED} models, the most it can. Take one out to add another.</p>}

      <div className="flex flex-wrap items-center gap-3">
        <button className={changed ? "btn" : "btn-secondary"}>Save routing</button>
        {changed && <span className="text-sm text-warn">Not saved yet: press Save routing to keep this order.</span>}
      </div>
    </form>
  );
}
