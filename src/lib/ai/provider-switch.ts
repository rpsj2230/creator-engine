// Turning a whole AI provider off and on again. Deactivating switches every
// model of the provider off (so no agent uses them and the Agents page does
// not offer them) and remembers which models were on; activating switches
// the same models back on, so the owner's choices and every agent's order
// come back as they were. Pure: the rules are tested directly.

export const PROVIDER_OFF_ACTION = "ai.provider_deactivated";

// The models to switch back on: those that were on when the provider was
// deactivated and still exist.
export function modelsToRestore(details: unknown, existingIds: string[]): string[] {
  const ids = (details as { model_ids?: unknown } | null)?.model_ids;
  if (!Array.isArray(ids)) return [];
  const existing = new Set(existingIds);
  return [...new Set(ids.map((v) => String(v)))].filter((id) => existing.has(id));
}

// The owner's saved order for one agent after an edit on the Agents page: the
// models shown there, in the order chosen, then the saved models of
// deactivated providers (hidden on the page, kept so they return to the
// order when the provider is activated again).
export function mergeHiddenRoute(visible: string[], saved: string[], hidden: Set<string>, max: number): string[] {
  const out = [...visible];
  for (const id of saved) if (hidden.has(id) && !out.includes(id)) out.push(id);
  return out.slice(0, max);
}

export function switchMessage(name: string, active: boolean, count: number, hasKey: boolean): string {
  if (!active) {
    return `${name} deactivated: ${count > 0 ? `its ${count} model${count === 1 ? " is" : "s are"} switched off and` : "its models are off and"} no agent uses ${name} until you activate it again.`;
  }
  if (count > 0) return `${name} activated: the same ${count} model${count === 1 ? " is" : "s are"} back on, in every agent's order as before.${hasKey ? "" : " Save its API key so they can answer."}`;
  return `${name} activated. ${hasKey ? "Switch on the models to use on its page." : "Save its API key, then switch on the models to use."}`;
}
