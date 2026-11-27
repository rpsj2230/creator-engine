import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { hasServerFallback, takesEffort, toClaude, withCacheMarks } from "./anthropic-core";
import { ProviderError, type ChatResult } from "./openai-compatible";
import { limitHeaders } from "./limits";
import type { ChatMessage } from "./types";

// Calls Claude through the official Anthropic SDK. The gateway reaches every
// other provider through one OpenAI-compatible client; Claude has its own
// request shape (a separate system field, image blocks, no sampling settings,
// thinking that is always on for the current models), so it has its own module.

// Room for the answer and for the model's thinking, which counts towards the
// limit. A small limit would be used up by thinking and cut the answer short.
// What a call costs is steered by `effort`, not by this ceiling.
const MAX_TOKENS = 16000;

export type ClaudeOptions = {
  timeoutMs?: number;
  // How hard the model thinks before answering. Thinking is billed as output
  // and is most of a call's cost: checking work needs less than writing it.
  effort?: "low" | "medium" | "high";
  // The opening part of the request that repeats across calls (kept cached).
  cachePrefix?: string;
};

// The rate-limit headers of a failed Claude request (retry-after and the
// anthropic-ratelimit-* headers), whichever form the SDK keeps them in.
function errorHeaders(error: unknown): Record<string, string> | undefined {
  const h = (error as { headers?: unknown } | null)?.headers;
  if (!h) return undefined;
  const get = typeof (h as Headers).get === "function" ? (n: string) => (h as Headers).get(n) : (n: string) => ((h as Record<string, string>)[n] ?? null);
  return limitHeaders(get);
}

function asProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof Anthropic.RateLimitError) return new ProviderError(`HTTP 429: ${error.message}`, 429, true, errorHeaders(error));
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("Request timed out", null, false);
  if (error instanceof Anthropic.APIConnectionError) return new ProviderError("Request network error", null, false);
  if (error instanceof Anthropic.APIError) return new ProviderError(`HTTP ${error.status ?? "?"}: ${error.message}`.slice(0, 320), error.status ?? null, false, errorHeaders(error));
  return new ProviderError(error instanceof Error ? error.message : "Request failed", null, false);
}

export async function anthropicChat(apiKey: string, model: string, messages: ChatMessage[], options: ClaudeOptions = {}): Promise<ChatResult> {
  // One retry here; beyond that the gateway moves on to the next model.
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: Math.max(options.timeoutMs ?? 0, 120_000) });
  // The system prompt (agent instructions and brand context) is the same for
  // every post, and a post's brief repeats across its writer and reviewer
  // calls: both are marked for Claude's prompt cache.
  const shaped = withCacheMarks(toClaude(messages), options.cachePrefix);
  const fallback = hasServerFallback(model);
  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      ...(shaped.system ? { system: shaped.system } : {}),
      messages: shaped.messages,
      // Stated rather than left to each model's own default, so depth and cost
      // are the same whichever Claude model is chosen.
      ...(takesEffort(model) ? { output_config: { effort: options.effort ?? "medium" } } : {}),
      // If Claude's safety checks decline a request, the API re-runs it on
      // another Claude model inside the same call.
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    if (response.stop_reason === "refusal") {
      throw new ProviderError(`The model declined this request${response.stop_details?.category ? ` (${response.stop_details.category})` : ""}`, 200, false);
    }
    const text = response.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("")
      .trim();
    if (!text) throw new ProviderError(response.stop_reason === "max_tokens" ? "The answer was cut off before any text was written" : "The provider returned an empty response", 200, false);
    return {
      text,
      inputTokens: response.usage.input_tokens ?? null,
      outputTokens: response.usage.output_tokens ?? null,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
    };
  } catch (error) {
    throw asProviderError(error);
  }
}

// The Claude models this key can use.
export async function anthropicListModels(apiKey: string): Promise<string[]> {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 20_000 });
  const ids: string[] = [];
  try {
    for await (const model of client.models.list()) ids.push(model.id);
  } catch (error) {
    throw asProviderError(error);
  }
  return ids.sort();
}
