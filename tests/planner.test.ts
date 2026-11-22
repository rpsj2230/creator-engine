import { describe, expect, it } from "vitest";
import { allocateSlots, leafPillars, planMonth, type PlannerIdea } from "@/lib/content/planner";
import type { Pillar } from "@/lib/types";

const p = (id: string, share: number, parent: string | null = null, order = 0, status: Pillar["status"] = "approved"): Pillar => ({
  id, brand_id: "b", parent_id: parent, name: id, slug: id, description: null, target_share: share, sort_order: order, provenance: "approved_decision", status,
});
// The NRI Techie split: 50% AI (10/15/10/10/5) and 50% NRI (15/10/10/10/5).
const pillars = [
  p("ai", 50, null, 0), p("nri", 50, null, 1),
  p("ai-tools", 10, "ai", 0), p("ai-agents", 15, "ai", 1), p("ai-auto", 10, "ai", 2), p("ai-edu", 10, "ai", 3), p("ai-news", 5, "ai", 4),
  p("sg-life", 15, "nri", 0), p("nri-exp", 10, "nri", 1), p("sg-in", 10, "nri", 2), p("careers", 10, "nri", 3), p("guides", 5, "nri", 4),
];
const ideasFor = (pillarId: string, n: number, status = "new"): PlannerIdea[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${pillarId}-${status}-${i}`, title: `${pillarId} ${i}`, pillar_id: pillarId, status }));

describe("allocateSlots", () => {
  it("splits 20 slots exactly by the approved shares and keeps the 50:50 balance", () => {
    const leaves = leafPillars(pillars);
    const slots = allocateSlots(leaves, 20);
    expect(Object.fromEntries(slots)).toEqual({
      "ai-tools": 2, "ai-agents": 3, "ai-auto": 2, "ai-edu": 2, "ai-news": 1,
      "sg-life": 3, "nri-exp": 2, "sg-in": 2, careers: 2, guides: 1,
    });
    const ai = leaves.filter((l) => l.parent_id === "ai").reduce((s, l) => s + slots.get(l.id)!, 0);
    expect(ai).toBe(10);
  });

  it("always assigns exactly the requested number of slots", () => {
    for (const count of [1, 7, 23, 25]) {
      const total = [...allocateSlots(leafPillars(pillars), count).values()].reduce((a, b) => a + b, 0);
      expect(total).toBe(count);
    }
  });

  it("ignores pillars that are not approved", () => {
    const leaves = leafPillars([p("a", 50), p("b", 50, null, 1, "proposed")]);
    expect(leaves.map((l) => l.id)).toEqual(["a"]);
  });
});

describe("planMonth", () => {
  const leaves = leafPillars(pillars);
  const full = leaves.flatMap((l) => ideasFor(l.id, 4));

  it("fills the month from real ideas, in proportion, on valid dates", () => {
    const plan = planMonth({ pillars, ideas: full, year: 2026, month: 12, count: 20 });
    expect(plan.items).toHaveLength(20);
    expect(plan.gaps).toEqual([]);
    expect(plan.items.every((i) => /^2026-12-(0[1-9]|[12]\d|3[01])$/.test(i.date))).toBe(true);
    expect(plan.items.filter((i) => i.pillarId.startsWith("ai")).length).toBe(10);
    expect(new Set(plan.items.map((i) => i.ideaId)).size).toBe(20);
  });

  it("alternates the two top-level pillars instead of clustering one", () => {
    const plan = planMonth({ pillars, ideas: full, year: 2026, month: 12, count: 20 });
    const side = plan.items.map((i) => (i.pillarId.startsWith("ai") ? "A" : "N")).join("");
    expect(side).not.toMatch(/AAA|NNN/);
  });

  it("reports a gap instead of inventing topics when a pillar lacks ideas", () => {
    const plan = planMonth({ pillars, ideas: full.filter((i) => i.pillar_id !== "ai-agents"), year: 2026, month: 12, count: 20 });
    expect(plan.items).toHaveLength(17);
    expect(plan.gaps).toEqual([{ pillarId: "ai-agents", pillarName: "ai-agents", wanted: 3, missing: 3 }]);
  });

  it("uses shortlisted ideas before other ideas and skips rejected or used ones", () => {
    const ideas = [...ideasFor("ai-news", 2, "new"), ...ideasFor("ai-news", 1, "shortlisted"), ...ideasFor("ai-news", 3, "rejected"), ...ideasFor("ai-news", 3, "used")];
    const plan = planMonth({ pillars, ideas, year: 2026, month: 12, count: 20 });
    expect(plan.items.map((i) => i.ideaId)).toEqual(["ai-news-shortlisted-0"]);
  });

  it("starts from the given day and stays inside a short month", () => {
    const plan = planMonth({ pillars, ideas: full, year: 2027, month: 2, count: 20, firstDay: 20 });
    const days = plan.items.map((i) => Number(i.date.slice(8)));
    expect(Math.min(...days)).toBe(20);
    expect(Math.max(...days)).toBeLessThanOrEqual(28);
  });
});
