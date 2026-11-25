import { describe, expect, it } from "vitest";
import { claudeCacheReadFactor, claudePrice, claudeStoredPrice, claudeTier, hasServerFallback, HIGHEST_CLAUDE_PRICE, isAnthropic, takesEffort, toClaude, withCacheMarks } from "@/lib/ai/anthropic-core";
import { estimateCostUsd } from "@/lib/ai/router";
import type { Model } from "@/lib/ai/types";
import { PROVIDER_PRESETS } from "@/lib/ai/presets";
import { isVisionModel } from "@/lib/ai/vision-core";

describe("recognising Anthropic", () => {
  it("goes by the API's own address, not by a name someone typed", () => {
    expect(isAnthropic("https://api.anthropic.com")).toBe(true);
    expect(isAnthropic("https://api.anthropic.com/v1/")).toBe(true);
    expect(isAnthropic("https://openrouter.ai/api/v1")).toBe(false);
    expect(isAnthropic("https://api.anthropic.com.evil.example/v1")).toBe(false);
    expect(isAnthropic("not a url")).toBe(false);
  });
  it("is in the provider list, marked as paid", () => {
    const preset = PROVIDER_PRESETS.find((p) => p.id === "anthropic");
    expect(preset).toBeDefined();
    expect(isAnthropic(preset!.base_url)).toBe(true);
    expect(preset!.note).toMatch(/no free tier/);
    expect(new Set(PROVIDER_PRESETS.map((p) => p.id)).size).toBe(PROVIDER_PRESETS.length);
  });
});

describe("toClaude", () => {
  it("moves system text into its own field and keeps the conversation in order", () => {
    const shaped = toClaude([
      { role: "system", content: "You are the scriptwriter." },
      { role: "user", content: "Write a hook." },
      { role: "assistant", content: "Here is one." },
      { role: "user", content: "Shorter." },
    ]);
    expect(shaped.system).toBe("You are the scriptwriter.");
    expect(shaped.messages).toEqual([
      { role: "user", content: "Write a hook." },
      { role: "assistant", content: "Here is one." },
      { role: "user", content: "Shorter." },
    ]);
  });
  it("has no system field when there is no system text", () => {
    expect(toClaude([{ role: "user", content: "Hi" }]).system).toBeUndefined();
  });
  it("turns a picture sent as a data URL into an image block, placed before the question", () => {
    const shaped = toClaude([{ role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/4AAQ" } }] }]);
    expect(shaped.messages[0].content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/4AAQ" } },
      { type: "text", text: "What is this?" },
    ]);
  });
  it("passes a web address for a picture through, and drops anything else", () => {
    const shaped = toClaude([{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.com/a.png" } }, { type: "image_url", image_url: { url: "javascript:alert(1)" } }, { type: "text", text: "Describe." }] }]);
    expect(shaped.messages[0].content).toEqual([{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }, { type: "text", text: "Describe." }]);
  });
});

describe("what each Claude model takes", () => {
  it("sends the effort setting only to models that accept it", () => {
    for (const m of ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2", "claude-opus-4-8", "claude-sonnet-4-6"]) expect(takesEffort(m), m).toBe(true);
    for (const m of ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-3-5-sonnet-20241022"]) expect(takesEffort(m), m).toBe(false);
  });
  it("asks for the built-in fallback only where the API offers it", () => {
    for (const m of ["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]) expect(hasServerFallback(m), m).toBe(true);
    for (const m of ["claude-haiku-5-5", "claude-sonnet-5", "claude-opus-4-8", "claude-haiku-4-5"]) expect(hasServerFallback(m), m).toBe(false);
  });
  it("knows the list prices, so spend can be estimated", () => {
    expect(claudePrice("claude-opus-5-5")).toEqual({ input: 4, output: 20 });
    expect(claudePrice("claude-sonnet-5-5")).toEqual({ input: 2, output: 10 });
    expect(claudePrice("claude-haiku-5-5")).toEqual({ input: 0.1, output: 0.5 });
    expect(claudePrice("claude-fable-5-2")).toEqual({ input: 8, output: 40 });
    expect(claudePrice("claude-opus-5")).toEqual({ input: 5, output: 25 });
    expect(claudePrice("some-future-model")).toBeNull();
    // Older models that the API still lists.
    expect(claudePrice("claude-opus-4-5-20251101")).toEqual({ input: 5, output: 25 });
    expect(claudePrice("claude-sonnet-4-5-20250929")).toEqual({ input: 3, output: 15 });
  });

  it("never stores a paid model as free, even when its price is not known", () => {
    expect(claudeStoredPrice("claude-sonnet-5-5")).toEqual({ input: 2, output: 10, known: true });
    const unknown = claudeStoredPrice("claude-3-haiku-20240307");
    expect(unknown.known).toBe(false);
    expect(unknown.input).toBe(HIGHEST_CLAUDE_PRICE.input);
    expect(unknown.output).toBe(HIGHEST_CLAUDE_PRICE.output);
    expect(unknown.input).toBeGreaterThan(0);
    expect(unknown.output).toBeGreaterThan(0);
    // Every model, known or not, gets both prices: rows saved together must
    // all carry them, or the database refuses the whole list.
    for (const id of ["claude-fable-5-2", "claude-opus-4-1-20250805", "anything-else"]) {
      const price = claudeStoredPrice(id);
      expect(Number.isFinite(price.input) && Number.isFinite(price.output)).toBe(true);
    }
  });
  it("treats Haiku as the quick tier and the rest as strong, and all of them as able to see", () => {
    expect(claudeTier("claude-haiku-5-5")).toBe("fast");
    expect(claudeTier("claude-opus-5-5")).toBe("strong");
    expect(claudeTier("claude-sonnet-5-5")).toBe("strong");
    expect(isVisionModel("claude-haiku-5-5")).toBe(true);
  });
});

describe("prompt caching", () => {
  const brief = `Topic: RAG explained\n${"Brief line. ".repeat(40)}`;
  it("marks the system prompt and the repeated brief, and keeps the request text the same", () => {
    const shaped = withCacheMarks(toClaude([{ role: "system", content: "You are the critic." }, { role: "user", content: `${brief}\n\nContent to review: v1` }]), brief);
    expect(shaped.system).toEqual([{ type: "text", text: "You are the critic.", cache_control: { type: "ephemeral" } }]);
    const blocks = shaped.messages[0].content as { type: string; text: string; cache_control?: unknown }[];
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ type: "text", text: brief, cache_control: { type: "ephemeral" } });
    expect(blocks[0].text + blocks[1].text).toBe(`${brief}\n\nContent to review: v1`);
    expect(blocks[1].cache_control).toBeUndefined();
  });
  it("leaves the request alone when the prefix does not open it, is too short, or is all of it", () => {
    const plain = withCacheMarks(toClaude([{ role: "user", content: "Something else entirely" }]), brief);
    expect(plain.messages[0].content).toBe("Something else entirely");
    expect(withCacheMarks(toClaude([{ role: "user", content: "short prefix and more" }]), "short prefix").messages[0].content).toBe("short prefix and more");
    expect(withCacheMarks(toClaude([{ role: "user", content: brief }]), brief).messages[0].content).toBe(brief);
    expect(withCacheMarks(toClaude([{ role: "user", content: "Hi" }])).system).toBeUndefined();
  });
  it("prices cached reads at the model's share and first writes at 1.25 times", () => {
    expect(claudeCacheReadFactor("claude-opus-5-5")).toBe(0.05);
    expect(claudeCacheReadFactor("claude-sonnet-5-5")).toBe(0.05);
    expect(claudeCacheReadFactor("claude-fable-5-2")).toBe(0.025);
    expect(claudeCacheReadFactor("claude-haiku-5-5")).toBe(0.1);
    const opus = { input_cost_per_mtok: 4, output_cost_per_mtok: 20 } as unknown as Model;
    // 1,000 fresh + 4,000 read from cache + 2,000 written + 1,000 out.
    const cost = estimateCostUsd(opus, 1000, 1000, { write: 2000, read: 4000, readFactor: 0.05 });
    expect(cost).toBeCloseTo((1000 * 4 + 2000 * 5 + 4000 * 0.2 + 1000 * 20) / 1_000_000, 10);
    expect(estimateCostUsd(opus, 1000, 1000)).toBeCloseTo((1000 * 4 + 1000 * 20) / 1_000_000, 10);
  });
});
