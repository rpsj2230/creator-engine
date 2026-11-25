import { describe, expect, it } from "vitest";
import { mergeHiddenRoute, modelsToRestore, switchMessage } from "@/lib/ai/provider-switch";

describe("provider switch", () => {
  it("restores only the models that were on and still exist", () => {
    expect(modelsToRestore({ model_ids: ["a", "b", "c", "a"] }, ["a", "c", "d"])).toEqual(["a", "c"]);
    expect(modelsToRestore(null, ["a"])).toEqual([]);
    expect(modelsToRestore({ model_ids: "a" }, ["a"])).toEqual([]);
  });

  it("keeps hidden models of deactivated providers after the shown order", () => {
    const hidden = new Set(["h1", "h2"]);
    expect(mergeHiddenRoute(["x", "y"], ["h1", "gone", "h2"], hidden, 40)).toEqual(["x", "y", "h1", "h2"]);
    expect(mergeHiddenRoute(["x"], ["h1", "h2"], hidden, 2)).toEqual(["x", "h1"]);
    expect(mergeHiddenRoute([], ["h1"], new Set(), 40)).toEqual([]);
  });

  it("says what happened", () => {
    expect(switchMessage("Groq", false, 3, true)).toMatch(/Groq deactivated: its 3 models are switched off/);
    expect(switchMessage("Groq", true, 1, true)).toMatch(/the same 1 model is back on/);
    expect(switchMessage("Groq", true, 0, false)).toMatch(/Save its API key/);
  });
});
