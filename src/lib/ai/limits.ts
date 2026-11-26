// Which providers and models to leave alone for a while, learnt from their
// own answers. A free plan runs out (for a minute or for the day), a key is
// refused, a model is removed or overloaded: trying again at once only
// spends the task's time. Each failure is read (the status, the provider's
// rate-limit headers, the wording of its error) and turned into a "rest":
// for the whole provider (an account-wide daily limit, a refused key, no
// credits) or for one model (its own limit, overloaded, too slow), until a
// time the provider gave or a sensible default. Routing skips what is
// resting; when the time is up the next task tries it again. A successful
// answer that says nothing is left (remaining requests 0) starts a rest
// before any request is refused. Pure: the rules are tested directly.

export type RestScope = "provider" | "model";
export type Rest = { scope: RestScope; until: string; reason: string };

export type ProviderKind = "openrouter" | "groq" | "cerebras" | "gemini" | "nvidia" | "anthropic" | "cloudflare" | "local" | "other";

export function providerKind(p: { name: string; base_url: string }): ProviderKind {
  const s = `${p.name} ${p.base_url}`.toLowerCase();
  if (s.includes("openrouter")) return "openrouter";
  if (s.includes("groq")) return "groq";
  if (s.includes("cerebras")) return "cerebras";
  if (s.includes("generativelanguage") || s.includes("gemini")) return "gemini";
  if (s.includes("nvidia")) return "nvidia";
  if (s.includes("anthropic")) return "anthropic";
  if (s.includes("cloudflare.com/client")) return "cloudflare";
  if (/ollama|lm ?studio|trycloudflare|ngrok|localhost|127\.0\.0\.1/.test(s)) return "local";
  return "other";
}

// "2m59.56s", "7.66s", "1h2m", "500ms" → milliseconds.
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!/^(\d+(\.\d+)?(ms|h|m|s))+$/.test(t)) return null;
  let ms = 0;
  for (const [, n, unit] of t.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) ms += Number(n) * (unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : unit === "s" ? 1000 : 1);
  return ms;
}

// A reset value in any of the forms providers use: seconds from now ("37",
// "37s"), a duration ("2m59s"), epoch seconds or milliseconds, or a date.
export function resetAt(value: string | null | undefined, now: Date): Date | null {
  if (!value) return null;
  const v = value.trim();
  const duration = parseDuration(v);
  if (duration !== null) return new Date(now.getTime() + duration);
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    if (n > 1e12) return new Date(n); // epoch milliseconds
    if (n > 1e9) return new Date(n * 1000); // epoch seconds
    return new Date(now.getTime() + n * 1000); // seconds from now
  }
  const d = Date.parse(v);
  return Number.isFinite(d) ? new Date(d) : null;
}

const nextUtcMidnight = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5));
// Google's free quotas reset at midnight in California (08:00 UTC, 07:00 in summer).
const nextPacificMidnight = (now: Date) => {
  const candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8, 5));
  return candidate.getTime() > now.getTime() ? candidate : new Date(candidate.getTime() + 86_400_000);
};
const later = (now: Date, ms: number) => new Date(now.getTime() + ms);

const header = (headers: Record<string, string> | undefined, ...names: string[]) => {
  if (!headers) return null;
  for (const n of names) {
    const v = headers[n.toLowerCase()];
    if (v !== undefined && v !== "") return v;
  }
  return null;
};

// Rate-limit headers worth keeping from a response (names in lower case).
export function limitHeaders(get: (name: string) => string | null): Record<string, string> {
  const names = [
    "retry-after",
    "x-ratelimit-limit-requests",
    "x-ratelimit-remaining-requests",
    "x-ratelimit-reset-requests",
    "x-ratelimit-limit-tokens",
    "x-ratelimit-remaining-tokens",
    "x-ratelimit-reset-tokens",
    "x-ratelimit-limit-requests-day",
    "x-ratelimit-remaining-requests-day",
    "x-ratelimit-reset-requests-day",
    "x-ratelimit-remaining-tokens-minute",
    "x-ratelimit-reset-tokens-minute",
    "x-ratelimit-limit",
    "x-ratelimit-remaining",
    "x-ratelimit-reset",
    "anthropic-ratelimit-requests-remaining",
    "anthropic-ratelimit-requests-reset",
  ];
  const out: Record<string, string> = {};
  for (const n of names) {
    const v = get(n);
    if (v !== null && v !== "") out[n] = v;
  }
  return out;
}

const DAILY = /per[ -]?day|daily|\bRPD\b|\bTPD\b|requests per day|free-models-per-day|quota.*day|day.*quota|PerDay/i;

// What a failure means for routing, or null when it says nothing lasting
// about the provider or the model (a problem with this one request).
export function classifyFailure(input: { provider: { name: string; base_url: string }; status: number | null; message: string; headers?: Record<string, string>; streak?: number; now?: Date }): Rest | null {
  const now = input.now ?? new Date();
  const kind = providerKind(input.provider);
  const msg = input.message ?? "";
  const status = input.status;
  const h = input.headers;
  const until = (d: Date) => d.toISOString();
  // Problems with this request only: no rest.
  if (status === 413 || (/context[_ ](length|window)|maximum context|too many tokens|(context|input|prompt) (is )?too long|request too large|request size exceeds|max_tokens/i.test(msg) && status !== 429)) return null;
  // A spending cap (Claude's monthly limit, or one the owner set): the whole provider, for a day.
  if (/enforced_spend_limit_reached|reached your (specified )?api usage limits|spend limit/i.test(msg)) return { scope: "provider", until: until(later(now, 24 * 3_600_000)), reason: "the provider's spending limit is reached" };
  if (/declined this request|cut off before|empty response/i.test(msg)) return null;
  // The key is refused, or there is no money or credit left: the whole provider.
  if (status === 401 || /invalid (api )?key|api key not valid|unauthori[sz]ed|authentication/i.test(msg)) return { scope: "provider", until: until(later(now, 6 * 3_600_000)), reason: "the API key was refused (save a new key to try again at once)" };
  if (status === 402 || /insufficient (credit|balance|quota)|out of credits|credit balance|payment required|billing/i.test(msg)) return { scope: "provider", until: until(later(now, 12 * 3_600_000)), reason: "no credits or free allowance left" };
  if (status === 403) return { scope: "provider", until: until(later(now, 3 * 3_600_000)), reason: "the provider refused access" };
  // The model is retired by the provider ("Gone", end of life): it will not
  // come back, so it rests for a month (the owner is told to switch it off).
  if (status === 410 || /end of life|no longer (available|supported|served)/i.test(msg)) return { scope: "model", until: until(later(now, 30 * 24 * 3_600_000)), reason: "the model is retired by the provider (switch it off)" };
  // A thinking model that used its whole answer room thinking: it needs more
  // room than these tasks give, so it rests for a few hours.
  if (/used all its room thinking|wrote no answer/i.test(msg)) return { scope: "model", until: until(later(now, 6 * 3_600_000)), reason: "the model thinks too long for these tasks" };
  // The model does not exist (any more) for this key.
  if (status === 404 || /model.*(not found|does not exist|not available|no endpoints|decommission|deprecated)|no endpoints found/i.test(msg)) return { scope: "model", until: until(later(now, 24 * 3_600_000)), reason: "the model is not available (switch it off, or load the model list again)" };
  if (status === 429 || /rate limit|too many requests|resource[_ ]exhausted|quota/i.test(msg)) {
    const daily = DAILY.test(msg) || header(h, "x-ratelimit-remaining-requests-day") === "0";
    const given =
      resetAt(header(h, "retry-after"), now) ??
      (daily ? resetAt(header(h, "x-ratelimit-reset-requests-day"), now) : null) ??
      resetAt(header(h, "x-ratelimit-reset", "x-ratelimit-reset-requests", "anthropic-ratelimit-requests-reset"), now) ??
      // Gemini gives the wait in its message ("retryDelay": "37s", "retry in 37.2s").
      resetAt(/retry(?:delay)?["':\s]+(?:in\s+)?"?(\d+(?:\.\d+)?s)/i.exec(msg)?.[1] ?? null, now);
    if (kind === "openrouter") {
      // A 429 from the model's source names it (provider_code): that model is busy.
      if (/provider_code|upstream|temporarily rate-limited/i.test(msg)) return { scope: "model", until: until(given ?? later(now, 2 * 60_000)), reason: "the model is busy at its source" };
      // OpenRouter's own limits are for the whole account, the same message for
      // both: its limit header tells them apart (20 a minute; 50 or 1,000 a day).
      const limit = Number(header(h, "x-ratelimit-limit") ?? NaN);
      const reset = resetAt(header(h, "x-ratelimit-reset"), now);
      const isDaily = daily || limit >= 50 || (reset !== null && reset.getTime() - now.getTime() > 3_600_000);
      if (isDaily) return { scope: "provider", until: until(reset ?? nextUtcMidnight(now)), reason: "the daily allowance for free models is used up" };
      // Refused several times in a row with no headers: most likely the day's allowance.
      if (!Number.isFinite(limit) && !given && (input.streak ?? 1) >= 3) return { scope: "provider", until: until(later(now, 2 * 3_600_000)), reason: "refused again and again (likely the daily allowance)" };
      return { scope: "provider", until: until(given ?? reset ?? later(now, 65_000)), reason: "the per-minute limit is reached" };
    }
    // Groq's request headers count the day: none left means the daily limit.
    if (kind === "groq" && header(h, "x-ratelimit-remaining-requests") === "0") {
      return { scope: "model", until: until(resetAt(header(h, "x-ratelimit-reset-requests"), now) ?? given ?? nextUtcMidnight(now)), reason: "this model's daily limit is reached" };
    }
    if (daily) return { scope: "model", until: until(given ?? (kind === "gemini" ? nextPacificMidnight(now) : nextUtcMidnight(now))), reason: "this model's daily limit is reached" };
    // A per-minute limit: a short rest (at least 20 seconds, at most 10 minutes).
    const minute = given && given.getTime() > now.getTime() ? Math.min(Math.max(given.getTime() - now.getTime(), 20_000), 10 * 60_000) : 65_000;
    return { scope: "model", until: until(later(now, minute)), reason: "the per-minute limit is reached" };
  }
  if (status === 498 || /capacity_exceeded/i.test(msg)) return { scope: "model", until: until(later(now, 2 * 60_000)), reason: "the model is at capacity" };
  // Overloaded or failing at the provider, or too slow: longer each time in a row.
  const streak = Math.max(1, input.streak ?? 1);
  const backoff = (base: number, cap: number) => Math.min(cap, base * 2 ** (streak - 1));
  if ((status !== null && status >= 500) || /overloaded|unavailable|bad gateway|service error/i.test(msg)) return { scope: "model", until: until(later(now, backoff(2 * 60_000, 30 * 60_000))), reason: "the model is overloaded or failing" };
  // Too slow: each try costs a minute or more of waiting, so the rest is long
  // (15 minutes, doubling each time in a row, up to 6 hours).
  if (/timed out|timeout|network error/i.test(msg)) return { scope: "model", until: until(later(now, backoff(15 * 60_000, 6 * 3_600_000))), reason: "the model is too slow to answer" };
  return null;
}

// A successful answer that says no requests are left: rest until the reset,
// without waiting to be refused.
export function restFromSuccess(input: { provider: { name: string; base_url: string }; headers?: Record<string, string>; now?: Date }): Rest | null {
  const now = input.now ?? new Date();
  const h = input.headers ?? {};
  const kind = providerKind(input.provider);
  // OpenRouter's limits are for the whole account; the others' for each model.
  const scope: RestScope = kind === "openrouter" ? "provider" : "model";
  if (header(h, "x-ratelimit-remaining-requests-day") === "0") {
    const at = resetAt(header(h, "x-ratelimit-reset-requests-day"), now) ?? nextUtcMidnight(now);
    return { scope, until: at.toISOString(), reason: "the daily limit is reached" };
  }
  const left = header(h, "x-ratelimit-remaining-requests", "x-ratelimit-remaining", "anthropic-ratelimit-requests-remaining");
  if (left === "0") {
    const at = resetAt(header(h, "x-ratelimit-reset-requests", "x-ratelimit-reset", "anthropic-ratelimit-requests-reset"), now) ?? later(now, 65_000);
    // Groq's request count is for the day; otherwise a reset more than an hour away is a daily allowance.
    const daily = kind === "groq" || at.getTime() - now.getTime() > 3_600_000;
    return { scope, until: at.toISOString(), reason: daily ? "the daily limit is reached" : "the per-minute limit is reached" };
  }
  return null;
}

// Rests are kept in the activity record of the call that taught them (no
// new table): "[rest provider 2026-11-26T08:05:00.000Z] the daily … | HTTP 429: …".
export const restNote = (rest: Rest) => `[rest ${rest.scope} ${rest.until}] ${rest.reason} |`;
const NOTE = /^\[rest (provider|model) ([0-9T:.\-Z]+)\] ([^|]*)\|/;
export function parseRestNote(text: string | null | undefined): Rest | null {
  const m = NOTE.exec(text ?? "");
  return m ? { scope: m[1] as RestScope, until: m[2], reason: m[3].trim() } : null;
}

export type RestCall = { provider_id: string | null; model_id: string | null; status: string; error?: string | null; created_at: string };
export type ActiveRests = { providers: Map<string, Rest>; models: Map<string, Rest> };
export const restKey = (providerId: string | null, modelId: string | null) => `${providerId ?? "?"}::${modelId ?? "?"}`;

// The rests in force now. `calls` are newest first. A later successful
// answer from the same provider (provider rest) or model (model rest) ends a
// rest early, and so does a fresh start the owner made (a new key saved).
// When several models of one provider rest for being down or slow at the
// same time, the whole provider rests (it is the provider, not the models).
export function activeRests(calls: RestCall[], now: Date, freshStart: Map<string, string> = new Map()): ActiveRests {
  const providers = new Map<string, Rest>();
  const models = new Map<string, Rest>();
  const okProvider = new Set<string>();
  const okModel = new Set<string>();
  const seenModel = new Set<string>();
  for (const call of calls) {
    const p = call.provider_id ?? "?";
    const k = restKey(call.provider_id, call.model_id);
    const fresh = freshStart.get(p);
    if (fresh && call.created_at < fresh) continue;
    const rest = parseRestNote(call.error);
    if (rest && Date.parse(rest.until) > now.getTime()) {
      if (rest.scope === "provider" && !okProvider.has(p) && !providers.has(p)) providers.set(p, rest);
      if (rest.scope === "model" && !okModel.has(k) && !seenModel.has(k)) models.set(k, rest);
    }
    if (call.status === "ok" && !rest) {
      okProvider.add(p);
      okModel.add(k);
    }
    seenModel.add(k);
  }
  // Three or more models of one provider down or slow at once: the provider rests.
  const downBy = new Map<string, Rest[]>();
  for (const [k, rest] of models) {
    if (!/overloaded|too slow/.test(rest.reason)) continue;
    const p = k.split("::")[0];
    downBy.set(p, [...(downBy.get(p) ?? []), rest]);
  }
  for (const [p, rests] of downBy) {
    if (rests.length >= 3 && !providers.has(p)) {
      const until = rests.map((r) => r.until).sort()[0];
      providers.set(p, { scope: "provider", until, reason: "several of its models are down or too slow" });
    }
  }
  return { providers, models };
}

// "until 13:30" in the brand's time zone, for messages and the AI Gateway page.
export function untilText(iso: string, zone = "Asia/Kolkata", now = new Date()): string {
  const d = new Date(iso);
  const sameDay = d.toLocaleDateString("en-GB", { timeZone: zone }) === now.toLocaleDateString("en-GB", { timeZone: zone });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone });
  return sameDay ? `until ${time}` : `until ${d.toLocaleDateString("en-GB", { weekday: "short", timeZone: zone })} ${time}`;
}
