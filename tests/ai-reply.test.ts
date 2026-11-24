import { describe, expect, it } from "vitest";
import { emptyReplyReason, isLimitRefusal, MAX_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS, outputLimit, readReply, stripThinking } from "@/lib/ai/reply-core";
import { deferProvider, extendRoute, failingStreaks, healthKey, healthyFirst, type Candidate } from "@/lib/ai/router";
import type { Model, Provider } from "@/lib/ai/types";

describe("room for the answer", () => {
  it("gives a thinking model far more room than the answer alone needs", () => {
    // 500 was the limit that left every model on the live system with no answer.
    expect(outputLimit(500)).toBe(MIN_OUTPUT_TOKENS);
    expect(outputLimit(1800)).toBe(7200);
    expect(outputLimit(undefined)).toBe(MIN_OUTPUT_TOKENS);
  });
  it("stays within what providers accept", () => {
    expect(outputLimit(20_000)).toBe(MAX_OUTPUT_TOKENS);
  });
  it("recognises a provider refusing the limit, so the request is sent again smaller", () => {
    expect(isLimitRefusal(400, "HTTP 400: max_tokens is too large: 4096. This model supports at most 2048")).toBe(true);
    expect(isLimitRefusal(400, "HTTP 400: This model's maximum context length is 8192 tokens")).toBe(true);
    expect(isLimitRefusal(400, "HTTP 400: invalid api key")).toBe(false);
    expect(isLimitRefusal(429, "HTTP 429: max_tokens per minute exceeded")).toBe(false);
  });
});

describe("reading a reply", () => {
  const reply = (message: Record<string, unknown>, finish = "stop") => readReply({ choices: [{ message, finish_reason: finish }] });

  it("returns the answer", () => {
    expect(reply({ content: " Five ideas. " }).text).toBe("Five ideas.");
  });
  it("joins an answer that arrives in parts", () => {
    expect(reply({ content: [{ type: "text", text: "One " }, { type: "text", text: "two" }] }).text).toBe("One two");
  });
  it("removes thinking written into the answer", () => {
    expect(reply({ content: "<think>Let me plan this.</think>\nThe script." }).text).toBe("The script.");
    expect(stripThinking("Before <thinking>hidden</thinking> after")).toBe("Before  after");
  });
  it("treats unfinished thinking as no answer", () => {
    const r = reply({ content: "<think>Still working out what to" }, "length");
    expect(r.text).toBe("");
    expect(emptyReplyReason(r)).toMatch(/thinking/);
  });
  it("says so when the model thought and wrote nothing, rather than calling it an empty response", () => {
    const r = reply({ content: null, reasoning_content: "The user wants five topics…" }, "length");
    expect(r.text).toBe("");
    expect(r.thoughtOnly).toBe(true);
    expect(emptyReplyReason(r)).toBe("The model used all its room thinking and wrote no answer");
  });
  it("reports a truly empty reply as such", () => {
    expect(emptyReplyReason(reply({ content: "" }))).toBe("The provider returned an empty response");
    expect(emptyReplyReason(readReply(null))).toBe("The provider returned an empty response");
  });
});

const provider = (id: string): Provider => ({ id, name: id.toUpperCase(), base_url: "https://x", enabled: true, priority: 1, requests_per_minute: null, requests_per_day: null, allow_personal_data: false, has_key: true }) as unknown as Provider;
const cand = (providerId: string, model: string): Candidate => ({ provider: provider(providerId), model: { id: `${providerId}-${model}`, provider_id: providerId, model_id: model, tier: "strong", family: "x", enabled: true } as unknown as Model, degraded: false });
const names = (list: Candidate[]) => list.map((c) => `${c.provider.id}/${c.model.model_id}`);

describe("falling over to another provider", () => {
  it("adds other providers' models after a pinned list that names only one provider", () => {
    const pinned = [cand("nv", "a"), cand("nv", "b")];
    const rest = [cand("nv", "a"), cand("nv", "c"), cand("or", "x"), cand("or", "y")];
    expect(names(extendRoute(pinned, rest))).toEqual(["nv/a", "nv/b", "or/x", "or/y", "nv/c"]);
  });
  it("puts a provider that keeps failing behind the others, without dropping it", () => {
    const queue = [cand("nv", "b"), cand("nv", "c"), cand("or", "x")];
    expect(names(deferProvider(queue, "nv"))).toEqual(["or/x", "nv/b", "nv/c"]);
  });
});

describe("remembering what failed", () => {
  const call = (providerId: string, model: string, status: string) => ({ provider_id: providerId, model_id: model, status });

  it("counts each model's most recent run of failures, newest first", () => {
    const streaks = failingStreaks([call("nv", "a", "error"), call("nv", "a", "error"), call("nv", "a", "ok"), call("nv", "a", "error"), call("nv", "b", "ok"), call("nv", "b", "error"), call("or", "x", "rate_limited")]);
    expect(streaks[healthKey("nv", "a")]).toBe(2);
    expect(streaks[healthKey("nv", "b")]).toBeUndefined();
    expect(streaks[healthKey("or", "x")]).toBe(1);
  });
  it("tries working models before one that has just failed twice running, and still keeps it in the list", () => {
    const list = [cand("nv", "a"), cand("nv", "b"), cand("or", "x")];
    const ordered = healthyFirst(list, { [healthKey("nv", "a")]: 2, [healthKey("or", "x")]: 1 });
    expect(names(ordered)).toEqual(["nv/b", "or/x", "nv/a"]);
  });
  it("changes nothing when nothing has failed", () => {
    const list = [cand("nv", "a"), cand("or", "x")];
    expect(healthyFirst(list, {})).toEqual(list);
  });
});
