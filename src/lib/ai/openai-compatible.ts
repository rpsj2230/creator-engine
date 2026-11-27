import { emptyReplyReason, isLimitRefusal, outputLimit, readReply } from "./reply-core";
import type { ChatMessage } from "./types";
import { limitHeaders } from "./limits";

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly rateLimited: boolean,
    // The provider's rate-limit headers (retry-after, x-ratelimit-*), when it sent any.
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

// `inputTokens` is the prompt read at full price; Claude also reports the
// parts written to and read from its prompt cache.
export type ChatResult = { text: string; inputTokens: number | null; outputTokens: number | null; cacheWriteTokens?: number; cacheReadTokens?: number; limits?: Record<string, string> };

async function request(url: string, apiKey: string, init: RequestInit, timeoutMs: number) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "timed out" : "network error";
    throw new ProviderError(`Request ${reason}`, null, false);
  }
  const headers = limitHeaders((name) => response.headers.get(name));
  if (!response.ok) {
    const body = (await response.text().catch(() => "")).slice(0, 400);
    throw new ProviderError(`HTTP ${response.status}: ${body || response.statusText}`, response.status, response.status === 429, headers);
  }
  return { data: await response.json(), headers };
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

// Every supported provider exposes the OpenAI-compatible chat API, so one
// client covers Gemini, Groq, OpenRouter, Cerebras, Cloudflare and others.
export async function chat(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {},
): Promise<ChatResult> {
  const send = (maxTokens: number | undefined) =>
    request(
      `${trimSlash(baseUrl)}/chat/completions`,
      apiKey,
      {
        method: "POST",
        body: JSON.stringify({
          model,
          messages,
          temperature: options.temperature ?? 0.7,
          ...(maxTokens ? { max_tokens: maxTokens } : {}),
        }),
      },
      options.timeoutMs ?? 60_000,
    );
  let answer;
  try {
    answer = await send(outputLimit(options.maxTokens));
  } catch (error) {
    // A model that allows less room than that is asked again with the smaller
    // limit the caller wanted (or the provider's own default).
    if (!(error instanceof ProviderError) || !isLimitRefusal(error.status, error.message)) throw error;
    answer = await send(options.maxTokens);
  }
  const data = answer.data;
  const reply = readReply(data);
  if (reply.text === "") throw new ProviderError(emptyReplyReason(reply), 200, false);
  return {
    text: reply.text,
    inputTokens: data?.usage?.prompt_tokens ?? null,
    outputTokens: data?.usage?.completion_tokens ?? null,
    ...(Object.keys(answer.headers).length > 0 ? { limits: answer.headers } : {}),
  };
}

export async function listModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const { data } = await request(`${trimSlash(baseUrl)}/models`, apiKey, { method: "GET" }, 20_000);
  const items: unknown[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return items
    .map((item) => (item as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string")
    .map((id) => id.replace(/^models\//, ""))
    .sort();
}
