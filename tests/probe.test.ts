import { describe, expect, it } from "vitest";
import { probeSummary, type ProbeResult } from "@/lib/ai/probe-core";

const ok = (model: string, ms: number): ProbeResult => ({ model, provider: "P", ok: true, ms, paid: false });
const bad = (model: string, error: string): ProbeResult => ({ model, provider: "P", ok: false, ms: 30000, error, paid: false });

describe("the report after testing every model", () => {
  it("names the models that answered, fastest first, and why the others did not", () => {
    const text = probeSummary([ok("nvidia/slow-one", 17200), ok("groq/fast-one", 900), bad("or/limited", "HTTP 429 rate limit"), bad("nv/gone", "HTTP 404 model not found"), bad("nv/sleepy", "The request timed out after 30 s")]);
    expect(text).toContain("2 of 5 models answered: fast-one (0.9 s), slow-one (17.2 s).");
    expect(text).toContain("limited (over its free limit)");
    expect(text).toContain("gone (no longer offered)");
    expect(text).toContain("sleepy (too slow)");
    expect(text).toContain("fastest first");
  });

  it("warns when only one model answers, and says what happens when none does", () => {
    expect(probeSummary([ok("a/one", 1000), bad("b/two", "HTTP 401 unauthorized")])).toContain("there is no spare");
    const none = probeSummary([bad("a/one", "timed out"), bad("b/two", "HTTP 403 forbidden")]);
    expect(none).toContain("None of the 2 models answered.");
    expect(none).toContain("evergreen bank");
    expect(none).toContain("two (key refused)");
  });

  it("says when paid models were left out, or when nothing is switched on", () => {
    expect(probeSummary([ok("a/one", 1000), ok("b/two", 2000)], 2)).toContain("2 paid models were not tested");
    expect(probeSummary([], 0)).toBe("No model is switched on yet.");
    expect(probeSummary([], 1)).toContain("Only paid models are switched on");
  });
});
