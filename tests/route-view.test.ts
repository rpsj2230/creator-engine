import { describe, expect, it } from "vitest";
import { automaticModels, MAX_PINNED, paidNote, type RouteModel } from "@/lib/ai/route-view";

const model = (id: string, provider: string, tier: "fast" | "strong", paid = false): RouteModel => ({ id, label: id, family: provider.toLowerCase(), tier, provider, paid });
const models = [model("nv-strong", "NVIDIA", "strong"), model("nv-fast", "NVIDIA", "fast"), model("or-strong", "OpenRouter", "strong"), model("claude", "Anthropic", "strong", true), model("claude-haiku", "Anthropic", "fast", true)];
const ids = (list: { model: RouteModel }[]) => list.map((entry) => entry.model.id);

describe("the models an agent tries by itself", () => {
  it("includes every switched-on model that is not in the owner's order", () => {
    const automatic = automaticModels(models, ["nv-strong"], "strong");
    expect(ids(automatic).sort()).toEqual(["claude", "claude-haiku", "nv-fast", "or-strong"]);
    // A model switched on later, from a new provider, is simply there.
    const later = [...models, model("groq-strong", "Groq", "strong")];
    expect(ids(automaticModels(later, ["nv-strong"], "strong"))).toContain("groq-strong");
  });

  it("tries other providers before more models of a provider already in the order", () => {
    const automatic = automaticModels([...models, model("nv-strong-2", "NVIDIA", "strong")], ["nv-strong"], "strong");
    const strong = automatic.filter((entry) => entry.lastResort === "");
    expect(ids(strong)).toEqual(["or-strong", "claude", "nv-strong-2"]);
  });

  it("keeps the other tier for last, and says which way it differs", () => {
    const forStrong = automaticModels(models, [], "strong");
    expect(ids(forStrong).slice(-2).sort()).toEqual(["claude-haiku", "nv-fast"]);
    expect(forStrong.filter((entry) => entry.lastResort === "weaker").length).toBe(2);
    const forFast = automaticModels(models, [], "fast");
    expect(ids(forFast).slice(0, 2).sort()).toEqual(["claude-haiku", "nv-fast"]);
    expect(forFast.filter((entry) => entry.lastResort === "stronger").length).toBe(3);
  });

  it("is empty when everything is already in the owner's order", () => {
    expect(automaticModels(models, models.map((m) => m.id), "strong")).toEqual([]);
  });

  it("lets an order hold many more than ten models", () => {
    expect(MAX_PINNED).toBeGreaterThanOrEqual(30);
  });
});

describe("what is said about paid models", () => {
  it("says nothing when every model is free", () => {
    expect(paidNote(models.filter((m) => !m.paid), 0)).toBe("");
  });
  it("warns that a paid model is never used without a budget", () => {
    expect(paidNote(models, 0)).toContain("never used while the monthly AI budget is $0.00");
  });
  it("names the budget when there is one", () => {
    expect(paidNote(models, 5)).toContain("$5.00");
  });
});
