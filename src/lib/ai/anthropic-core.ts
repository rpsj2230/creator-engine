import type { ChatMessage } from "./types";

// Shaping a request for Claude from the gateway's provider-neutral messages.
// Pure helpers, so they are tested without a network call; the call itself is
// in anthropic.ts and goes through the official Anthropic SDK.

// A provider is Anthropic when its address is Anthropic's own API.
export function isAnthropic(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === "api.anthropic.com";
  } catch {
    return false;
  }
}

export type ClaudeImage =
  | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp"; data: string } }
  | { type: "image"; source: { type: "url"; url: string } };
export type ClaudeBlock = { type: "text"; text: string } | ClaudeImage;
export type ClaudeMessage = { role: "user" | "assistant"; content: string | ClaudeBlock[] };

const DATA_URL = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/;

// The gateway's messages as Claude takes them: system text goes in its own
// field, and an image sent as a data URL becomes an image block.
export function toClaude(messages: ChatMessage[]): { system: string | undefined; messages: ClaudeMessage[] } {
  const system: string[] = [];
  const out: ClaudeMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      system.push(typeof message.content === "string" ? message.content : message.content.map((p) => (p.type === "text" ? p.text : "")).join("\n"));
      continue;
    }
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: message.content });
      continue;
    }
    const blocks: ClaudeBlock[] = [];
    for (const part of message.content) {
      if (part.type === "text") {
        blocks.push({ type: "text", text: part.text });
        continue;
      }
      const data = DATA_URL.exec(part.image_url.url);
      if (data) blocks.push({ type: "image", source: { type: "base64", media_type: data[1] as "image/jpeg", data: data[2] } });
      else if (/^https:\/\//.test(part.image_url.url)) blocks.push({ type: "image", source: { type: "url", url: part.image_url.url } });
    }
    // Claude reads an image best when it comes before the question about it.
    blocks.sort((a, b) => Number(b.type === "image") - Number(a.type === "image"));
    out.push({ role: message.role, content: blocks });
  }
  return { system: system.length > 0 ? system.join("\n\n") : undefined, messages: out };
}

// Models that take the `effort` setting (the current generation and the 4.6+
// family). Older ones reject it.
export function takesEffort(model: string): boolean {
  return /^claude-(fable|mythos|opus-(5|4-[5678])|sonnet-(5|4-6)|haiku-5)/.test(model);
}

// Models for which the API can re-run a declined request on another Claude
// model inside the same call.
export function hasServerFallback(model: string): boolean {
  return ["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"].includes(model);
}

// List prices in US dollars per million tokens (input, output), as published
// for Anthropic's own API when this was written. They are used to estimate
// spend; the bill itself comes from Anthropic.
const PRICES: [RegExp, number, number][] = [
  [/^claude-(fable|mythos)-5-2/, 8, 40],
  [/^claude-(fable|mythos)-5/, 10, 50],
  [/^claude-opus-5-5/, 4, 20],
  [/^claude-opus-(5|4-[5678])/, 5, 25],
  [/^claude-sonnet-5/, 2, 10],
  [/^claude-sonnet-4-[56]/, 3, 15],
  [/^claude-haiku-5-5/, 0.1, 0.5],
  [/^claude-haiku-4-5/, 1, 5],
];

export function claudePrice(model: string): { input: number; output: number } | null {
  const row = PRICES.find(([pattern]) => pattern.test(model));
  return row ? { input: row[1], output: row[2] } : null;
}

// The price stored for a Claude model. Every Claude model is paid, so one
// whose list price is not known here is never stored as costing nothing (the
// app would then treat it as free): it is given the dearest known price, so
// the spend estimate errs high until the owner enters the real one.
export const HIGHEST_CLAUDE_PRICE = { input: Math.max(...PRICES.map((row) => row[1])), output: Math.max(...PRICES.map((row) => row[2])) };
export function claudeStoredPrice(model: string): { input: number; output: number; known: boolean } {
  const price = claudePrice(model);
  return price ? { ...price, known: true } : { ...HIGHEST_CLAUDE_PRICE, known: false };
}

// What a cached prompt token costs, as a share of the model's input price
// (5-minute cache): a twentieth on Opus 5.5 and Sonnet 5.5, a fortieth on
// Fable and Mythos 5.1 and 5.2, a tenth on the others.
export function claudeCacheReadFactor(model: string): number {
  if (/^claude-(fable|mythos)-5-[12]/.test(model)) return 0.025;
  if (/^claude-(opus|sonnet)-5-5/.test(model)) return 0.05;
  return 0.1;
}

export type ClaudeSystem = { type: "text"; text: string; cache_control?: { type: "ephemeral" } }[];

// Marks what repeats across calls for Claude's prompt cache: the system
// prompt (the agent's instructions and the brand's context, the same for
// every post) and, when given, the opening part of the request that repeats
// within one post (its brief). Repeats then cost a fraction of the price.
// A prefix that does not open the first user message is left unmarked.
export function withCacheMarks(shaped: { system: string | undefined; messages: ClaudeMessage[] }, cachePrefix?: string): { system: ClaudeSystem | undefined; messages: ClaudeMessage[] } {
  const system: ClaudeSystem | undefined = shaped.system ? [{ type: "text", text: shaped.system, cache_control: { type: "ephemeral" } }] : undefined;
  const messages = [...shaped.messages];
  const first = messages[0];
  if (cachePrefix && cachePrefix.length >= 200 && first?.role === "user" && typeof first.content === "string" && first.content.startsWith(cachePrefix) && first.content.slice(cachePrefix.length).trim().length > 0) {
    const blocks: (ClaudeBlock & { cache_control?: { type: "ephemeral" } })[] = [
      { type: "text", text: cachePrefix, cache_control: { type: "ephemeral" } },
      { type: "text", text: first.content.slice(cachePrefix.length) },
    ];
    messages[0] = { role: "user", content: blocks };
  }
  return { system, messages };
}

// Haiku is the quick, low-cost tier; everything else is a strong model.
export function claudeTier(model: string): "fast" | "strong" {
  return /haiku/.test(model) ? "fast" : "strong";
}
