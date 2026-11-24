// What the Model routing box shows for one agent: the owner's ordered list,
// and every other switched-on model, which is tried by itself after that list.
// It mirrors how the gateway builds an agent's route, so a model switched on
// later, from any provider, is seen here without anyone adding it. Pure.

export type RouteModel = {
  id: string;
  label: string;
  family: string;
  tier: "fast" | "strong";
  provider: string;
  // Paid for by use (Claude, for example). Used only while the brand's
  // monthly AI budget has money left.
  paid: boolean;
};

// The most models an owner can put in their own order.
export const MAX_PINNED = 40;

// The switched-on models that are not in the owner's list, in the order they
// are tried after it: the agent's own tier first, and within it models from
// providers the list does not use before those it does (so the work can reach
// another provider). Then the other tier, as a last resort: quick models for
// an agent that needs a strong one, strong models for a quick agent.
export type AutomaticModel = { model: RouteModel; lastResort: "" | "weaker" | "stronger" };
export function automaticModels(models: RouteModel[], pinned: string[], agentTier: "fast" | "strong"): AutomaticModel[] {
  const chosen = new Set(pinned);
  const byId = new Map(models.map((m) => [m.id, m]));
  const pinnedProviders = new Set(pinned.map((id) => byId.get(id)?.provider).filter(Boolean));
  const rest = models.filter((m) => !chosen.has(m.id));
  const order = (list: RouteModel[]) => [...list.filter((m) => !pinnedProviders.has(m.provider)), ...list.filter((m) => pinnedProviders.has(m.provider))];
  const own = order(rest.filter((m) => m.tier === agentTier)).map((model) => ({ model, lastResort: "" as const }));
  const other = order(rest.filter((m) => m.tier !== agentTier)).map((model) => ({ model, lastResort: agentTier === "strong" ? ("weaker" as const) : ("stronger" as const) }));
  return [...own, ...other];
}

// A plain sentence about paid models, given the brand's monthly AI budget.
export function paidNote(models: RouteModel[], budgetUsd: number): string {
  if (!models.some((m) => m.paid)) return "";
  return budgetUsd > 0
    ? `Paid models (marked “paid”) are used only while this month's AI budget of $${budgetUsd.toFixed(2)} has money left; after that they are skipped and the free models carry on.`
    : "Paid models (marked “paid”) are switched on but are never used while the monthly AI budget is $0.00. To let them run, set a budget under AI Gateway → Providers and usage.";
}

// An agent's list with one model moved (or added) to the top; the rest keep
// their order. Used to put one model first for every agent at once.
export function putFirst(route: string[], modelId: string, max = MAX_PINNED): string[] {
  return [modelId, ...route.filter((id) => id !== modelId)].slice(0, max);
}
