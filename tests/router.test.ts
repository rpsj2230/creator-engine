import { describe, expect, it } from "vitest";
import { estimateCostUsd, guessFamily, planAgentRoute, planRoute } from "@/lib/ai/router";
import type { Model, Provider } from "@/lib/ai/types";

const provider = (over: Partial<Provider>): Provider => ({
  id: "p1",
  name: "P1",
  base_url: "https://example.test/v1",
  enabled: true,
  priority: 10,
  requests_per_minute: 10,
  requests_per_day: 100,
  allow_personal_data: true,
  has_key: true,
  ...over,
});
const model = (over: Partial<Model>): Model => ({
  id: "m1",
  provider_id: "p1",
  model_id: "strong-model",
  tier: "strong",
  family: "google",
  priority: 100,
  enabled: true,
  input_cost_per_mtok: 0,
  output_cost_per_mtok: 0,
  ...over,
});
const base = { tier: "strong" as const, remainingBudgetUsd: 0 };

describe("planRoute", () => {
  it("orders candidates by provider priority", () => {
    const plan = planRoute(
      [provider({ id: "b", name: "B", priority: 20 }), provider({ id: "a", name: "A", priority: 5 })],
      [model({ id: "mb", provider_id: "b" }), model({ id: "ma", provider_id: "a" })],
      {},
      base,
    );
    expect(plan.candidates.map((c) => c.provider.name)).toEqual(["A", "B"]);
  });

  it("skips providers that are disabled, keyless or over quota", () => {
    const plan = planRoute(
      [
        provider({ id: "off", name: "Off", enabled: false }),
        provider({ id: "nokey", name: "NoKey", has_key: false }),
        provider({ id: "day", name: "Day" }),
        provider({ id: "min", name: "Min" }),
        provider({ id: "ok", name: "Ok" }),
      ],
      ["off", "nokey", "day", "min", "ok"].map((id) => model({ id: `m-${id}`, provider_id: id })),
      { day: { lastMinute: 0, today: 100 }, min: { lastMinute: 10, today: 10 } },
      base,
    );
    expect(plan.candidates.map((c) => c.provider.name)).toEqual(["Ok"]);
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      "per-minute request quota used",
      "daily request quota used",
      "no API key saved",
      "provider disabled",
    ].sort((a, b) => plan.skipped.findIndex((s) => s.reason === a) - plan.skipped.findIndex((s) => s.reason === b)));
    expect(plan.skipped).toHaveLength(4);
  });

  it("never falls back to a weaker model unless the caller allows it", () => {
    const providers = [provider({})];
    const models = [model({ tier: "fast", model_id: "fast-model" })];
    expect(planRoute(providers, models, {}, base).candidates).toHaveLength(0);
    const degraded = planRoute(providers, models, {}, { ...base, allowDegraded: true });
    expect(degraded.candidates).toHaveLength(1);
    expect(degraded.candidates[0].degraded).toBe(true);
  });

  it("keeps a reviewer off the writer's model family", () => {
    const plan = planRoute(
      [provider({})],
      [model({ id: "g", family: "google" }), model({ id: "m", family: "meta", model_id: "other" })],
      {},
      { ...base, excludeFamilies: ["Google"] },
    );
    expect(plan.candidates.map((c) => c.model.family)).toEqual(["meta"]);
  });

  it("blocks paid models when no budget remains and allows them when it does", () => {
    const providers = [provider({})];
    const models = [model({ input_cost_per_mtok: 1, output_cost_per_mtok: 4 })];
    expect(planRoute(providers, models, {}, base).candidates).toHaveLength(0);
    expect(planRoute(providers, models, {}, { ...base, remainingBudgetUsd: 2 }).candidates).toHaveLength(1);
  });

  it("does not send personal knowledge to providers that are not cleared for it", () => {
    const plan = planRoute([provider({ allow_personal_data: false })], [model({})], {}, { ...base, containsPersonalData: true });
    expect(plan.candidates).toHaveLength(0);
  });
});

describe("planAgentRoute", () => {
  const providers = [
    provider({ id: "a", name: "A", priority: 50 }),
    provider({ id: "b", name: "B", priority: 1 }),
  ];
  const models = [
    model({ id: "m1", provider_id: "a", model_id: "alpha", family: "google", tier: "fast" }),
    model({ id: "m2", provider_id: "b", model_id: "bravo", family: "meta", tier: "strong" }),
    model({ id: "m3", provider_id: "a", model_id: "charlie", family: "qwen", tier: "strong" }),
  ];
  const req = { remainingBudgetUsd: 0 as number };

  it("tries models in the exact order given, ignoring tier and provider priority", () => {
    const plan = planAgentRoute(providers, models, {}, ["m1", "m2", "m3"], req);
    expect(plan.candidates.map((c) => c.model.model_id)).toEqual(["alpha", "bravo", "charlie"]);
    expect(plan.candidates.every((c) => !c.degraded)).toBe(true);
  });

  it("skips an unknown or disabled model but keeps the rest of the chain", () => {
    const withOff = [...models, model({ id: "m4", provider_id: "b", model_id: "delta", enabled: false })];
    const plan = planAgentRoute(providers, withOff, {}, ["missing", "m4", "m2"], req);
    expect(plan.candidates.map((c) => c.model.model_id)).toEqual(["bravo"]);
    expect(plan.skipped).toHaveLength(2);
  });

  it("skips a model whose provider is over quota", () => {
    const plan = planAgentRoute(providers, models, { a: { lastMinute: 0, today: 100 } }, ["m1", "m2"], req);
    expect(plan.candidates.map((c) => c.model.model_id)).toEqual(["bravo"]);
    expect(plan.skipped[0].reason).toBe("daily request quota used");
  });

  it("excludes models of the family under review", () => {
    const plan = planAgentRoute(providers, models, {}, ["m1", "m2", "m3"], { ...req, excludeFamilies: ["Meta"] });
    expect(plan.candidates.map((c) => c.model.family)).toEqual(["google", "qwen"]);
  });

  it("blocks paid models when no budget remains and allows them when it does", () => {
    const paid = [model({ id: "p", provider_id: "a", model_id: "paid", input_cost_per_mtok: 1, output_cost_per_mtok: 4 })];
    expect(planAgentRoute(providers, paid, {}, ["p"], req).candidates).toHaveLength(0);
    expect(planAgentRoute(providers, paid, {}, ["p"], { ...req, remainingBudgetUsd: 5 }).candidates).toHaveLength(1);
  });
});

describe("helpers", () => {
  it("estimates cost from token counts", () => {
    expect(estimateCostUsd(model({ input_cost_per_mtok: 1, output_cost_per_mtok: 4 }), 1_000_000, 500_000)).toBe(3);
  });
  it("guesses model families", () => {
    expect(guessFamily("gemini-flash-latest")).toBe("google");
    expect(guessFamily("llama-3.3-70b-versatile")).toBe("meta");
    expect(guessFamily("mystery")).toBe("unknown");
  });
});

describe("paid models as a safety net", () => {
  const free = model({ id: "free1", provider_id: "a", model_id: "free-1", input_cost_per_mtok: 0, output_cost_per_mtok: 0 } as never);
  const free2 = model({ id: "free2", provider_id: "a", model_id: "free-2", input_cost_per_mtok: 0, output_cost_per_mtok: 0 } as never);
  const paid = model({ id: "paid1", provider_id: "b", model_id: "claude-sonnet", input_cost_per_mtok: 3, output_cost_per_mtok: 15 } as never);
  const provider = { id: "a", name: "A" } as never;
  const c = (m: unknown) => ({ provider, model: m, degraded: false }) as never;

  it("tries the free models first, unless the owner put the paid one in their own order", async () => {
    const { freeFirst } = await import("@/lib/ai/router");
    const queue = [c(paid), c(free), c(free2)];
    expect(freeFirst(queue).map((x: { model: { id: string } }) => x.model.id)).toEqual(["free1", "free2", "paid1"]);
    expect(freeFirst(queue, new Set(["paid1"])).map((x: { model: { id: string } }) => x.model.id)).toEqual(["paid1", "free1", "free2"]);
  });

  it("gives the paid model its turn before the task's time runs out", async () => {
    const { paidTurnNow, PAID_RESERVE_MS } = await import("@/lib/ai/router");
    const queue = [c(free), c(free2), c(paid)];
    // Plenty of time: another free model first.
    expect(paidTurnNow(queue, 200_000, 45_000)).toBe(-1);
    // Another free attempt would eat into the time kept for the paid model: the paid one now.
    expect(paidTurnNow(queue, PAID_RESERVE_MS + 30_000, 45_000)).toBe(2);
    // No paid model, or the paid one is already next: nothing to move.
    expect(paidTurnNow([c(free), c(free2)], 10_000, 45_000)).toBe(-1);
    expect(paidTurnNow([c(paid), c(free)], 10_000, 45_000)).toBe(-1);
  });
});
