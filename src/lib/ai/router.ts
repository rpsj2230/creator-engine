import type { Model, ModelTier, Provider, ProviderUsage } from "./types";

export type RouteRequest = {
  tier: ModelTier;
  // Model families to avoid, e.g. the family that wrote the draft under review.
  excludeFamilies?: string[];
  // True when the prompt contains the owner's personal knowledge.
  containsPersonalData?: boolean;
  // Remaining paid budget in USD; zero means only free models are allowed.
  remainingBudgetUsd: number;
  // Whether a fast model may stand in when no strong model is available.
  allowDegraded?: boolean;
};

export type Candidate = { provider: Provider; model: Model; degraded: boolean };
export type Skipped = { provider: string; model?: string; reason: string };
export type RoutePlan = { candidates: Candidate[]; skipped: Skipped[] };

const isFree = (m: Model) => Number(m.input_cost_per_mtok) === 0 && Number(m.output_cost_per_mtok) === 0;

// Decides which models to try and in what order. Pure, so the routing rules
// can be tested without any network or database.
export function planRoute(
  providers: Provider[],
  models: Model[],
  usage: Record<string, ProviderUsage>,
  request: RouteRequest,
): RoutePlan {
  const skipped: Skipped[] = [];
  const exclude = new Set((request.excludeFamilies ?? []).map((f) => f.toLowerCase()));
  const usable: Provider[] = [];

  for (const provider of [...providers].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))) {
    const used = usage[provider.id] ?? { lastMinute: 0, today: 0 };
    if (!provider.enabled) skipped.push({ provider: provider.name, reason: "provider disabled" });
    else if (!provider.has_key) skipped.push({ provider: provider.name, reason: "no API key saved" });
    else if (request.containsPersonalData && !provider.allow_personal_data)
      skipped.push({ provider: provider.name, reason: "not allowed to receive personal knowledge" });
    else if (provider.requests_per_day !== null && used.today >= provider.requests_per_day)
      skipped.push({ provider: provider.name, reason: "daily request quota used" });
    else if (provider.requests_per_minute !== null && used.lastMinute >= provider.requests_per_minute)
      skipped.push({ provider: provider.name, reason: "per-minute request quota used" });
    else usable.push(provider);
  }

  const pick = (tier: ModelTier, degraded: boolean): Candidate[] => {
    const result: Candidate[] = [];
    for (const provider of usable) {
      for (const model of models.filter((m) => m.provider_id === provider.id && m.tier === tier)) {
        if (!model.enabled) continue;
        if (exclude.has(model.family.toLowerCase())) {
          skipped.push({ provider: provider.name, model: model.model_id, reason: "same model family as the work under review" });
        } else if (!isFree(model) && request.remainingBudgetUsd <= 0) {
          skipped.push({ provider: provider.name, model: model.model_id, reason: "paid model and no budget remaining" });
        } else {
          result.push({ provider, model, degraded });
        }
      }
    }
    return result;
  };

  const candidates = pick(request.tier, false);
  // A weaker model is only ever used when the caller has explicitly accepted
  // lower quality; otherwise the task waits for a strong model.
  if (request.tier === "strong" && request.allowDegraded) candidates.push(...pick("fast", true));
  return { candidates, skipped };
}

export function estimateCostUsd(model: Model, inputTokens: number, outputTokens: number) {
  return (inputTokens * Number(model.input_cost_per_mtok) + outputTokens * Number(model.output_cost_per_mtok)) / 1_000_000;
}

const FAMILY_PATTERNS: [RegExp, string][] = [
  [/gemini|gemma/i, "google"],
  [/llama|meta/i, "meta"],
  [/gpt|openai|o[134]-/i, "openai"],
  [/qwen/i, "alibaba"],
  [/deepseek/i, "deepseek"],
  [/mistral|mixtral|codestral/i, "mistral"],
  [/claude/i, "anthropic"],
  [/kimi|moonshot/i, "moonshot"],
  [/grok/i, "xai"],
  [/glm|zhipu/i, "zhipu"],
];

export function guessFamily(modelId: string) {
  return FAMILY_PATTERNS.find(([pattern]) => pattern.test(modelId))?.[1] ?? "unknown";
}
