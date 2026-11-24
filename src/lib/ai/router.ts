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
// Why a provider cannot take work right now, or null if it can.
export function providerSkipReason(
  provider: Provider,
  usage: Record<string, ProviderUsage>,
  containsPersonalData: boolean,
): string | null {
  const used = usage[provider.id] ?? { lastMinute: 0, today: 0 };
  if (!provider.enabled) return "provider disabled";
  if (!provider.has_key) return "no API key saved";
  if (containsPersonalData && !provider.allow_personal_data) return "not allowed to receive personal knowledge";
  if (provider.requests_per_day !== null && used.today >= provider.requests_per_day) return "daily request quota used";
  if (provider.requests_per_minute !== null && used.lastMinute >= provider.requests_per_minute) return "per-minute request quota used";
  return null;
}

// Routes an agent through an explicit, ordered list of model ids from any
// provider, trying each in turn and skipping ones that are unavailable, over
// quota, over budget, or of a family the caller excludes.
export function planAgentRoute(
  providers: Provider[],
  models: Model[],
  usage: Record<string, ProviderUsage>,
  orderedModelIds: string[],
  request: Omit<RouteRequest, "tier" | "allowDegraded">,
): RoutePlan {
  const skipped: Skipped[] = [];
  const exclude = new Set((request.excludeFamilies ?? []).map((f) => f.toLowerCase()));
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const modelById = new Map(models.map((m) => [m.id, m]));
  const candidates: Candidate[] = [];
  for (const id of orderedModelIds) {
    const model = modelById.get(id);
    if (!model || !model.enabled) {
      skipped.push({ provider: "?", model: id, reason: "model is off or no longer exists" });
      continue;
    }
    const provider = providerById.get(model.provider_id);
    if (!provider) {
      skipped.push({ provider: "?", model: model.model_id, reason: "provider missing" });
      continue;
    }
    const reason = providerSkipReason(provider, usage, request.containsPersonalData ?? false);
    if (reason) {
      skipped.push({ provider: provider.name, model: model.model_id, reason });
      continue;
    }
    if (exclude.has(model.family.toLowerCase())) {
      skipped.push({ provider: provider.name, model: model.model_id, reason: "same model family as the work under review" });
      continue;
    }
    if (!isFree(model) && request.remainingBudgetUsd <= 0) {
      skipped.push({ provider: provider.name, model: model.model_id, reason: "paid model and no budget remaining" });
      continue;
    }
    candidates.push({ provider, model, degraded: false });
  }
  return { candidates, skipped };
}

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
    const reason = providerSkipReason(provider, usage, request.containsPersonalData ?? false);
    if (reason) skipped.push({ provider: provider.name, reason });
    else usable.push(provider);
  }

  const pick = (tier: ModelTier, degraded: boolean): Candidate[] => {
    const result: Candidate[] = [];
    for (const provider of usable) {
      const provModels = models
        .filter((m) => m.provider_id === provider.id && m.tier === tier)
        .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100) || a.model_id.localeCompare(b.model_id));
      for (const model of provModels) {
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

// ------------------------------------------------------------------ fall-over
// A pinned list can name models from one provider only. If that provider is
// having a bad hour, every model on the list fails the same way. So the models
// ordinary routing would use are added after the list, those from providers
// the list does not use first, and the work can still reach another provider.
export function extendRoute(pinned: Candidate[], rest: Candidate[]): Candidate[] {
  const seen = new Set(pinned.map((c) => c.model.id));
  const pinnedProviders = new Set(pinned.map((c) => c.provider.id));
  const extra = rest.filter((c) => !seen.has(c.model.id));
  return [...pinned, ...extra.filter((c) => !pinnedProviders.has(c.provider.id)), ...extra.filter((c) => pinnedProviders.has(c.provider.id))];
}

export const healthKey = (providerId: string | null | undefined, modelId: string | null | undefined): string => `${providerId ?? ""}:${modelId ?? ""}`;

// How many times in a row each model has failed most recently. `calls` are
// newest first; a success ends that model's run.
export function failingStreaks(calls: { provider_id: string | null; model_id: string | null; status: string }[]): Record<string, number> {
  const streak: Record<string, number> = {};
  const settled = new Set<string>();
  for (const call of calls) {
    const key = healthKey(call.provider_id, call.model_id);
    if (settled.has(key)) continue;
    if (call.status === "ok") settled.add(key);
    else if (call.status === "error" || call.status === "rate_limited") streak[key] = (streak[key] ?? 0) + 1;
  }
  return streak;
}

// What was learnt from recent work is used: a model that has just failed
// several times in a row is tried after the ones that have not, instead of
// first again. It is still tried, so it comes back by itself once it works.
export function healthyFirst(candidates: Candidate[], streaks: Record<string, number>, threshold = 2): Candidate[] {
  const failing = (c: Candidate) => (streaks[healthKey(c.provider.id, c.model.model_id)] ?? 0) >= threshold;
  return [...candidates.filter((c) => !failing(c)), ...candidates.filter(failing)];
}

// Within one task: once a provider has failed twice running (or said it is
// over its limit), its remaining models wait until the other providers' have
// been tried.
export function deferProvider(queue: Candidate[], providerId: string): Candidate[] {
  return [...queue.filter((c) => c.provider.id !== providerId), ...queue.filter((c) => c.provider.id === providerId)];
}

export function estimateCostUsd(model: Model, inputTokens: number, outputTokens: number) {
  return (inputTokens * Number(model.input_cost_per_mtok) + outputTokens * Number(model.output_cost_per_mtok)) / 1_000_000;
}

const FAMILY_PATTERNS: [RegExp, string][] = [
  [/gemini|gemma/i, "google"],
  [/nemotron|nemo|nvclip|nv-embed/i, "nvidia"],
  [/llama|meta/i, "meta"],
  [/gpt|openai|o[134]-/i, "openai"],
  [/qwen/i, "alibaba"],
  [/deepseek/i, "deepseek"],
  [/mistral|mixtral|codestral/i, "mistral"],
  [/claude/i, "anthropic"],
  [/kimi|moonshot/i, "moonshot"],
  [/minimax/i, "minimax"],
  [/stepfun|step-\d/i, "stepfun"],
  [/grok/i, "xai"],
  [/glm|zhipu|z-ai/i, "zhipu"],
];

// Models that are not general chat models: embeddings, safety, retrieval, code
// completion, vision utilities. These are kept as "fast" and rarely used.
const UTILITY = /embed|rerank|retriev|guard|safety|moderation|content-safety|\bpii\b|detector|nvclip|\bclip\b|ocr|translate|riva|calibration|arctic-embed|-vl-embed|nemoretriever|qa-\d|starcoder|laguna|synthetic-video|cosmos-reason/i;
// Clearly capable chat/reasoning models.
const CAPABLE = /nemotron.*(ultra|super|nano-omni|lightning)|llama-3\.[13]-?70b|llama-3\.3|deepseek-r1|deepseek-v3|qwen.*(72b|32b|max|235b)|mixtral-8x22|mistral-large|glm-[45]|kimi-k\d|minimax-m|gpt-oss-120b|step-[45]|command-r-plus|gemma-[0-9]+-(12b|27b|31b)/i;

// Best-guess tier for a model id. Utilities are fast; clearly capable or large
// (>=30B) models are strong; everything else defaults to fast.
// Whether a model is a usable free chat model, so the list stays to what the
// agents can actually use. OpenRouter charges for everything except ids ending
// in ":free"; utility models (embeddings, safety, retrieval) are never chat.
export function isFreeChatModel(modelId: string, isOpenRouter: boolean): boolean {
  if (UTILITY.test(modelId)) return false;
  if (isOpenRouter && !/:free$/i.test(modelId)) return false;
  return true;
}

// A model worth keeping in the list: a free chat model that is also strong.
// Used to trim long provider catalogues to only the models the agents use.
export function isStrongFreeModel(modelId: string, isOpenRouter: boolean): boolean {
  return isFreeChatModel(modelId, isOpenRouter) && guessTier(modelId) === "strong";
}

export function guessTier(modelId: string): "fast" | "strong" {
  if (UTILITY.test(modelId)) return "fast";
  if (CAPABLE.test(modelId)) return "strong";
  const size = modelId.match(/(\d+(?:\.\d+)?)\s*b\b/i);
  if (size && Number(size[1]) >= 30) return "strong";
  return "fast";
}

export function guessFamily(modelId: string) {
  return FAMILY_PATTERNS.find(([pattern]) => pattern.test(modelId))?.[1] ?? "unknown";
}
