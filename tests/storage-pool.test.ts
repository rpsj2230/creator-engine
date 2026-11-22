import { describe, expect, it } from "vitest";
import { pickTarget, poolSummary, type PoolTarget } from "@/lib/storage/pool";

const GB = 1024 ** 3;
const t = (over: Partial<PoolTarget> & { id: string }): PoolTarget => ({
  name: over.id,
  capacityBytes: 10 * GB,
  usedBytes: 0,
  enabled: true,
  priority: 100,
  ...over,
});

describe("pickTarget", () => {
  it("prefers the emptiest target at the same priority, so files spread evenly", () => {
    const pick = pickTarget([t({ id: "a", usedBytes: 6 * GB }), t({ id: "b", usedBytes: 1 * GB })], GB);
    expect(pick?.id).toBe("b");
  });

  it("honours priority first, even when a preferred target is fuller", () => {
    const pick = pickTarget([t({ id: "a", priority: 10, usedBytes: 8 * GB }), t({ id: "b", priority: 20, usedBytes: 0 })], GB);
    expect(pick?.id).toBe("a");
  });

  it("skips disabled targets", () => {
    expect(pickTarget([t({ id: "a", enabled: false }), t({ id: "b", usedBytes: 5 * GB })], GB)?.id).toBe("b");
  });

  it("skips a target the file would overflow, and returns null when nothing fits", () => {
    expect(pickTarget([t({ id: "a", usedBytes: 9.5 * GB })], GB)).toBeNull();
    expect(pickTarget([t({ id: "a", usedBytes: 9 * GB }), t({ id: "b", usedBytes: 9.5 * GB })], GB)?.id).toBe("a");
  });

  it("accepts a file that fills a target exactly", () => {
    expect(pickTarget([t({ id: "a", usedBytes: 9 * GB })], GB)?.id).toBe("a");
  });

  it("returns null for an empty pool", () => expect(pickTarget([], GB)).toBeNull());

  it("breaks ties deterministically by name", () => {
    expect(pickTarget([t({ id: "zeta", name: "Zeta" }), t({ id: "alpha", name: "Alpha" })], GB)?.name).toBe("Alpha");
  });
});

describe("poolSummary", () => {
  it("adds capacity and usage across targets", () => {
    const s = poolSummary([t({ id: "a", usedBytes: 2 * GB }), t({ id: "b", usedBytes: 3 * GB })]);
    expect(s.capacity).toBe(20 * GB);
    expect(s.used).toBe(5 * GB);
    expect(s.free).toBe(15 * GB);
  });
});
