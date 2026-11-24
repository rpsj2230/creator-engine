import { describe, expect, it } from "vitest";
import { emptyReplyReason, isLimitRefusal, MAX_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS, outputLimit, readReply, stripThinking } from "@/lib/ai/reply-core";
import { deferProvider, extendRoute, healthKey, healthRank, modelHealth, rankByHealth, withSameFamily, type Candidate } from "@/lib/ai/router";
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

describe("remembering what worked and what failed", () => {
  const call = (providerId: string, model: string, status: string, extra: { latency_ms?: number; error?: string } = {}) => ({ provider_id: providerId, model_id: model, status, ...extra });

  it("reads each model's latest result, its run of failures and its usual speed, newest first", () => {
    const health = modelHealth([
      call("nv", "a", "error", { error: "Request timed out" }),
      call("nv", "a", "error", { error: "HTTP 500" }),
      call("nv", "a", "ok", { latency_ms: 900 }),
      call("nv", "b", "ok", { latency_ms: 3000 }),
      call("nv", "b", "error"),
      call("nv", "b", "ok", { latency_ms: 1000 }),
      call("nv", "b", "ok", { latency_ms: 2000 }),
      call("or", "x", "rate_limited"),
    ]);
    expect(health[healthKey("nv", "a")]).toMatchObject({ lastOk: false, streak: 2, timedOut: true, okMs: 900 });
    expect(health[healthKey("nv", "b")]).toMatchObject({ lastOk: true, streak: 0, timedOut: false, okMs: 2000 });
    expect(health[healthKey("or", "x")]).toMatchObject({ lastOk: false, streak: 1, timedOut: false });
  });

  it("ranks a model that just answered ahead of an untried one, and both ahead of failing ones", () => {
    expect(healthRank({ lastOk: true, streak: 0, timedOut: false, okMs: 800 })).toBe(0);
    expect(healthRank(undefined)).toBe(1);
    expect(healthRank({ lastOk: false, streak: 1, timedOut: false, okMs: null })).toBe(2);
    // One wait that ran out is as bad as failing twice: it cost a whole minute.
    expect(healthRank({ lastOk: false, streak: 1, timedOut: true, okMs: null })).toBe(3);
    expect(healthRank({ lastOk: false, streak: 2, timedOut: false, okMs: null })).toBe(3);
  });

  it("tries proven models first and keeps failing ones as a last resort, in their usual order within each group", () => {
    const list = [cand("nv", "slow"), cand("nv", "new"), cand("nv", "good"), cand("or", "flaky"), cand("or", "good")];
    const health = modelHealth([
      call("nv", "slow", "error", { error: "Request timed out" }),
      call("nv", "good", "ok", { latency_ms: 700 }),
      call("or", "flaky", "error", { error: "HTTP 502" }),
      call("or", "good", "ok", { latency_ms: 1200 }),
    ]);
    expect(names(rankByHealth(list, health))).toEqual(["nv/good", "or/good", "nv/new", "or/flaky", "nv/slow"]);
  });

  it("changes nothing when nothing is known", () => {
    const list = [cand("nv", "a"), cand("or", "x")];
    expect(rankByHealth(list, {})).toEqual(list);
  });

  it("keeps the owner's first choice first even when it has never been used, but not when it has just been failing", () => {
    // The owner put Claude first; free models that answered lately must not jump ahead of it.
    const list = [cand("an", "opus"), cand("an", "sonnet"), cand("nv", "good"), cand("or", "good")];
    const health = modelHealth([call("nv", "good", "ok", { latency_ms: 700 }), call("or", "good", "ok", { latency_ms: 900 })]);
    const pinned = new Set(["an-opus", "an-sonnet"]);
    expect(names(rankByHealth(list, health, pinned))).toEqual(["an/opus", "an/sonnet", "nv/good", "or/good"]);
    // Without the owner's order the proven models still go first.
    expect(names(rankByHealth(list, health))).toEqual(["nv/good", "or/good", "an/opus", "an/sonnet"]);
    // A pinned model that has just failed twice drops back behind working ones.
    const failing = modelHealth([call("an", "opus", "error", { error: "HTTP 500" }), call("an", "opus", "error", { error: "HTTP 500" }), call("nv", "good", "ok", { latency_ms: 700 })]);
    expect(names(rankByHealth(list, failing, pinned))[0]).toBe("an/sonnet");
    expect(names(rankByHealth(list, failing, pinned)).indexOf("an/opus")).toBeGreaterThan(names(rankByHealth(list, failing, pinned)).indexOf("nv/good"));
  });
});

describe("a reviewer from the writer's own family, as a last resort", () => {
  const call = (providerId: string, model: string, status: string, error?: string) => ({ provider_id: providerId, model_id: model, status, error });

  it("is used before other-family models that keep failing, and after ones that have not", () => {
    const independent = [cand("or", "untried"), cand("nv", "slow-other")];
    const same = [cand("nv", "writer-family"), cand("or", "untried")];
    const health = modelHealth([call("nv", "writer-family", "ok"), call("nv", "slow-other", "error", "Request timed out")]);
    const queue = withSameFamily(independent, same, health);
    expect(names(queue)).toEqual(["or/untried", "nv/writer-family", "nv/slow-other"]);
    expect(queue.map((c) => Boolean(c.sameFamily))).toEqual([false, true, false]);
  });

  it("never goes ahead of a different family that is answering", () => {
    const health = modelHealth([call("nv", "writer-family", "ok"), call("or", "good", "ok")]);
    expect(names(withSameFamily([cand("or", "good")], [cand("nv", "writer-family")], health))).toEqual(["or/good", "nv/writer-family"]);
  });
});
