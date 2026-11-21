import type { ChatMessage } from "./types";

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly rateLimited: boolean,
  ) {
    super(message);
  }
}

export type ChatResult = { text: string; inputTokens: number | null; outputTokens: number | null };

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
  if (!response.ok) {
    const body = (await response.text().catch(() => "")).slice(0, 300);
    throw new ProviderError(`HTTP ${response.status}: ${body || response.statusText}`, response.status, response.status === 429);
  }
  return response.json();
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
  const data = await request(
    `${trimSlash(baseUrl)}/chat/completions`,
    apiKey,
    {
      method: "POST",
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature ?? 0.7,
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      }),
    },
    options.timeoutMs ?? 60_000,
  );
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || text.trim() === "") {
    throw new ProviderError("The provider returned an empty response", 200, false);
  }
  return {
    text,
    inputTokens: data?.usage?.prompt_tokens ?? null,
    outputTokens: data?.usage?.completion_tokens ?? null,
  };
}

export async function listModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const data = await request(`${trimSlash(baseUrl)}/models`, apiKey, { method: "GET" }, 20_000);
  const items: unknown[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return items
    .map((item) => (item as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string")
    .map((id) => id.replace(/^models\//, ""))
    .sort();
}
