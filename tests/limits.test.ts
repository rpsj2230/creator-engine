import { describe, expect, it } from "vitest";
import { activeRests, classifyFailure, parseDuration, parseRestNote, providerKind, resetAt, restFromSuccess, restKey, restNote } from "@/lib/ai/limits";

const now = new Date("2026-11-26T03:00:00Z");
const openrouter = { name: "OpenRouter", base_url: "https://openrouter.ai/api/v1" };
const groq = { name: "Groq", base_url: "https://api.groq.com/openai/v1" };
const gemini = { name: "Google Gemini", base_url: "https://generativelanguage.googleapis.com/v1beta/openai" };
const nvidia = { name: "NVIDIA NIM", base_url: "https://integrate.api.nvidia.com/v1" };
const cerebras = { name: "Cerebras", base_url: "https://api.cerebras.ai/v1" };

describe("reading limits", () => {
  it("reads durations and reset times in every form", () => {
    expect(parseDuration("2m59.56s")).toBeCloseTo(179_560, 0);
    expect(parseDuration("500ms")).toBe(500);
    expect(parseDuration("soon")).toBeNull();
    expect(resetAt("37", now)!.toISOString()).toBe("2026-11-26T03:00:37.000Z");
    expect(resetAt("1795700000000", now)!.getTime()).toBe(1795700000000);
    expect(resetAt("1795700000", now)!.getTime()).toBe(1795700000000);
    expect(resetAt("7m", now)!.toISOString()).toBe("2026-11-26T03:07:00.000Z");
    expect(providerKind(gemini)).toBe("gemini");
    expect(providerKind({ name: "Ollama (your computer)", base_url: "https://x.trycloudflare.com/v1" })).toBe("local");
  });
});

describe("what a failure means", () => {
  it("OpenRouter's free daily allowance rests the whole provider until it resets (told apart by its limit header)", () => {
    const body = 'HTTP 429: {"error":{"code":429,"message":"Rate limit exceeded","metadata":{"error_type":"rate_limit_exceeded"}}}';
    const r = classifyFailure({ provider: openrouter, status: 429, message: body, headers: { "x-ratelimit-limit": "50", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795708800000" }, now });
    expect(r).toEqual({ scope: "provider", until: new Date(1795708800000).toISOString(), reason: "the daily allowance for free models is used up" });
    const m = classifyFailure({ provider: openrouter, status: 429, message: body, headers: { "x-ratelimit-limit": "20", "x-ratelimit-reset": String(now.getTime() + 40_000) }, now });
    expect(m).toMatchObject({ scope: "provider", reason: "the per-minute limit is reached" });
    // Refused again and again without headers: rested longer as likely daily.
    expect(classifyFailure({ provider: openrouter, status: 429, message: body, streak: 3, now })?.reason).toMatch(/likely the daily allowance/);
  });

  it("Groq: none of the day's requests left is the daily limit; Gemini's key error is the whole provider", () => {
    const g = classifyFailure({ provider: groq, status: 429, message: "HTTP 429: rate limit", headers: { "retry-after": "2", "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "5h" }, now });
    expect(g).toMatchObject({ scope: "model", until: "2026-11-26T08:00:00.000Z", reason: "this model's daily limit is reached" });
    expect(classifyFailure({ provider: gemini, status: 400, message: 'HTTP 400: {"error":{"status":"INVALID_ARGUMENT","message":"API key not valid. Please pass a valid API key."}}', now })?.scope).toBe("provider");
    expect(classifyFailure({ provider: gemini, status: 500, message: "HTTP 500: Your input context is too long", now })).toBeNull();
    expect(classifyFailure({ provider: { name: "Anthropic (Claude)", base_url: "https://api.anthropic.com" }, status: 429, message: "HTTP 429: You have reached your API usage limits", now })?.scope).toBe("provider");
  });

  it("an OpenRouter model busy at its source rests only that model, briefly", () => {
    const r = classifyFailure({ provider: openrouter, status: 429, message: 'HTTP 429: {"error":{"message":"Rate limit exceeded","metadata":{"provider_code":429}}}', now });
    expect(r?.scope).toBe("model");
    expect(Date.parse(r!.until) - now.getTime()).toBeLessThanOrEqual(2 * 60_000);
  });

  it("Groq and Cerebras limits are per model, until the time they give", () => {
    const g = classifyFailure({ provider: groq, status: 429, message: "HTTP 429: Rate limit reached for model llama in organization on requests per day (RPD): Limit 1000", headers: { "retry-after": "420" }, now });
    expect(g).toMatchObject({ scope: "model", reason: "this model's daily limit is reached" });
    expect(g!.until).toBe("2026-11-26T03:07:00.000Z");
    const c = classifyFailure({ provider: cerebras, status: 429, message: "HTTP 429: too many requests", headers: { "x-ratelimit-remaining-requests-day": "0", "x-ratelimit-reset-requests-day": "3600" }, now });
    expect(c).toMatchObject({ scope: "model", until: "2026-11-26T04:00:00.000Z" });
  });

  it("Gemini: a per-minute wait from its message; a daily quota until midnight in California", () => {
    const m = classifyFailure({ provider: gemini, status: 429, message: 'HTTP 429: [{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"37s"}]}}]', now });
    expect(m).toMatchObject({ scope: "model", until: "2026-11-26T03:00:37.000Z" });
    const d = classifyFailure({ provider: gemini, status: 429, message: "HTTP 429: Quota exceeded for metric: generate_content_free_tier_requests, limit: 250, GenerateRequestsPerDayPerProjectPerModel", now });
    expect(d).toMatchObject({ scope: "model", until: "2026-11-26T08:05:00.000Z" });
  });

  it("NVIDIA's limits are per model now", () => {
    expect(classifyFailure({ provider: nvidia, status: 429, message: "HTTP 429: Too Many Requests", now })?.scope).toBe("model");
  });

  it("a refused key or no credit rests the provider; a missing model rests the model", () => {
    expect(classifyFailure({ provider: groq, status: 401, message: "HTTP 401: Invalid API Key", now })?.scope).toBe("provider");
    expect(classifyFailure({ provider: openrouter, status: 402, message: "HTTP 402: insufficient credits", now })?.scope).toBe("provider");
    expect(classifyFailure({ provider: groq, status: 404, message: "HTTP 404: The model `x` does not exist", now })).toMatchObject({ scope: "model" });
  });

  it("slow or overloaded models rest longer each time in a row; one bad request rests nothing", () => {
    const a = classifyFailure({ provider: nvidia, status: null, message: "Request timed out", streak: 1, now });
    const b = classifyFailure({ provider: nvidia, status: null, message: "Request timed out", streak: 3, now });
    expect(Date.parse(b!.until) - Date.parse(a!.until)).toBeGreaterThan(0);
    expect(classifyFailure({ provider: groq, status: 503, message: "HTTP 503: overloaded", now })?.scope).toBe("model");
    expect(classifyFailure({ provider: groq, status: 400, message: "HTTP 400: This model's maximum context length is 8192 tokens", now })).toBeNull();
  });

  it("a successful answer with nothing left starts the rest early", () => {
    expect(restFromSuccess({ provider: groq, headers: { "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2m" }, now })).toMatchObject({ scope: "model", until: "2026-11-26T03:02:00.000Z", reason: "the daily limit is reached" });
    expect(restFromSuccess({ provider: { name: "Anthropic (Claude)", base_url: "https://api.anthropic.com" }, headers: { "anthropic-ratelimit-requests-remaining": "0", "anthropic-ratelimit-requests-reset": "2026-11-26T03:00:30Z" }, now })).toMatchObject({ scope: "model", reason: "the per-minute limit is reached" });
    expect(restFromSuccess({ provider: groq, headers: { "x-ratelimit-remaining-requests": "12" }, now })).toBeNull();
  });
});

describe("rests in force", () => {
  const note = (scope: "provider" | "model", until: string) => restNote({ scope, until, reason: "the daily limit is reached" });
  it("skips a resting provider until a newer answer or a new key", () => {
    const calls = [
      { provider_id: "or", model_id: "a:free", status: "rate_limited", error: `${note("provider", "2026-11-27T00:05:00.000Z")} HTTP 429`, created_at: "2026-11-26T02:00:00Z" },
      { provider_id: "or", model_id: "b:free", status: "ok", error: null, created_at: "2026-11-26T01:00:00Z" },
    ];
    expect(activeRests(calls, now).providers.get("or")?.until).toBe("2026-11-27T00:05:00.000Z");
    const later = [{ provider_id: "or", model_id: "b:free", status: "ok", error: null, created_at: "2026-11-26T02:30:00Z" }, ...calls];
    expect(activeRests(later, now).providers.has("or")).toBe(false);
    expect(activeRests(calls, now, new Map([["or", "2026-11-26T02:10:00Z"]])).providers.has("or")).toBe(false);
  });

  it("a model rest ends when its time is up; three models down rest the provider", () => {
    const calls = [
      { provider_id: "g", model_id: "m1", status: "rate_limited", error: `${note("model", "2026-11-26T02:59:00.000Z")} x`, created_at: "2026-11-26T02:58:00Z" },
      { provider_id: "n", model_id: "x1", status: "error", error: `${restNote({ scope: "model", until: "2026-11-26T03:10:00.000Z", reason: "the model is too slow to answer" })} t`, created_at: "2026-11-26T02:59:00Z" },
      { provider_id: "n", model_id: "x2", status: "error", error: `${restNote({ scope: "model", until: "2026-11-26T03:08:00.000Z", reason: "the model is overloaded or failing" })} t`, created_at: "2026-11-26T02:58:30Z" },
      { provider_id: "n", model_id: "x3", status: "error", error: `${restNote({ scope: "model", until: "2026-11-26T03:12:00.000Z", reason: "the model is too slow to answer" })} t`, created_at: "2026-11-26T02:58:10Z" },
    ];
    const r = activeRests(calls, now);
    expect(r.models.has(restKey("g", "m1"))).toBe(false);
    expect(r.models.has(restKey("n", "x1"))).toBe(true);
    expect(r.providers.get("n")?.until).toBe("2026-11-26T03:08:00.000Z");
    expect(parseRestNote("no note")).toBeNull();
  });
});

describe("failures seen in practice", () => {
  const nv = { name: "NVIDIA NIM", base_url: "https://integrate.api.nvidia.com/v1" };
  const now = new Date("2026-11-26T08:00:00Z");
  it("rests a retired model (HTTP 410 Gone) for a month", () => {
    const r = classifyFailure({ provider: nv, status: 410, message: 'HTTP 410: {"title":"Gone","detail":"The model has reached its end of life"}', now });
    expect(r?.scope).toBe("model");
    expect(Date.parse(r!.until) - now.getTime()).toBe(30 * 86_400_000);
  });
  it("rests a thinking model that wrote no answer for hours", () => {
    const r = classifyFailure({ provider: nv, status: null, message: "The model used all its room thinking and wrote no answer", now });
    expect(r?.scope).toBe("model");
    expect(Date.parse(r!.until) - now.getTime()).toBe(6 * 3_600_000);
  });
  it("rests a model that times out for 15 minutes, doubling, at most 6 hours", () => {
    const first = classifyFailure({ provider: nv, status: null, message: "Request timed out", now, streak: 1 });
    const third = classifyFailure({ provider: nv, status: null, message: "Request timed out", now, streak: 3 });
    const tenth = classifyFailure({ provider: nv, status: null, message: "Request timed out", now, streak: 10 });
    expect(Date.parse(first!.until) - now.getTime()).toBe(15 * 60_000);
    expect(Date.parse(third!.until) - now.getTime()).toBe(60 * 60_000);
    expect(Date.parse(tenth!.until) - now.getTime()).toBe(6 * 3_600_000);
  });
});
