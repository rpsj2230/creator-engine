// What the multi-select bar offers for the ticked posts of a list, from the
// stage each row carries (stage.ts). An action that only fits some stages
// (approving a script, scheduling a finished post) is shown only when a row
// of the list can take it, counts the ticked rows it fits, and is sent only
// those rows; the others are left as they are. The action that fits most of
// the ticked rows leads. Rows without a stage (a single-purpose list, such as
// Needs me → Ready to schedule) keep every action, as before.
// Pure: tested directly.

const FITS: Partial<Record<string, readonly string[]>> = {
  approve: ["draft", "in_review", "needs_revision", "ready_for_approval"],
  approve_as_is: ["draft", "in_review", "needs_revision", "ready_for_approval"],
  // Not "reserve": a post kept on the shelf is scheduled from the Reserve
  // page on purpose, never swept up with a list.
  schedule: ["ready_to_schedule", "publish_failed"],
};

// The actions that lead the bar when they fit the ticked rows.
const LEADS = ["approve", "approve_as_is", "schedule"];

export type BulkRow = { id: string; stage: string | null; ticked: boolean };

export function bulkFits(kind: string, stage: string | null | undefined): boolean {
  const only = FITS[kind];
  return !only || !stage || only.includes(stage);
}

export function bulkPlan<K extends string>(actions: readonly K[], rows: readonly BulkRow[], primary?: K): { shown: K[]; ids: Record<string, string[]>; skipped: Record<string, number>; primary: K | undefined } {
  const known = rows.some((r) => r.stage);
  const ticked = rows.filter((r) => r.ticked);
  const shown = actions.filter((a) => !known || rows.length === 0 || rows.some((r) => bulkFits(a, r.stage)));
  const ids: Record<string, string[]> = {};
  const skipped: Record<string, number> = {};
  for (const a of shown) {
    ids[a] = ticked.filter((r) => bulkFits(a, r.stage)).map((r) => r.id);
    skipped[a] = ticked.length - ids[a].length;
  }
  const leads = shown.filter((a) => LEADS.includes(a));
  let lead: K | undefined = primary && shown.includes(primary) ? primary : leads[0];
  if (ticked.length > 0) {
    const best = [...leads].sort((a, b) => ids[b].length - ids[a].length || (a === primary ? -1 : b === primary ? 1 : 0))[0];
    if (best && ids[best].length > 0) lead = best;
  }
  return { shown, ids, skipped, primary: lead };
}
