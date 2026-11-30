import { describe, expect, it } from "vitest";
import { bulkFits, bulkPlan } from "@/lib/content/bulk-core";

const row = (id: string, stage: string | null, ticked = false) => ({ id, stage, ticked });
const ACTIONS = ["approve", "schedule", "reject", "delete"] as const;

describe("the multi-select bar's actions", () => {
  it("schedule fits only posts ready to schedule (or whose publishing failed), never the reserve shelf", () => {
    expect(bulkFits("schedule", "ready_to_schedule")).toBe(true);
    expect(bulkFits("schedule", "publish_failed")).toBe(true);
    for (const s of ["reserve", "scheduled", "published", "ready_for_approval", "building", "draft"]) expect(bulkFits("schedule", s)).toBe(false);
    expect(bulkFits("approve", "ready_for_approval")).toBe(true);
    expect(bulkFits("approve", "ready_to_schedule")).toBe(false);
    expect(bulkFits("delete", "scheduled")).toBe(true);
  });

  it("ticked posts that are ready to schedule get Schedule selected, leading the bar, with only those posts", () => {
    const rows = [row("a", "scheduled"), row("b", "scheduled"), row("c", "ready_to_schedule", true), row("d", "ready_to_schedule", true), row("e", "ready_for_approval")];
    const plan = bulkPlan(ACTIONS, rows, "approve");
    expect(plan.shown).toEqual(["approve", "schedule", "reject", "delete"]);
    expect(plan.primary).toBe("schedule");
    expect(plan.ids.schedule).toEqual(["c", "d"]);
    expect(plan.ids.approve).toEqual([]);
    expect(plan.ids.delete).toEqual(["c", "d"]);
  });

  it("a mixed tick sends each action only the posts it fits; the bigger share leads", () => {
    const rows = [row("a", "ready_for_approval", true), row("b", "ready_to_schedule", true), row("c", "ready_for_approval", true)];
    const plan = bulkPlan(ACTIONS, rows, "approve");
    expect(plan.primary).toBe("approve");
    expect(plan.ids.approve).toEqual(["a", "c"]);
    expect(plan.skipped.approve).toBe(1);
    expect(plan.ids.schedule).toEqual(["b"]);
    expect(plan.skipped.schedule).toBe(2);
  });

  it("an action no post of the list can take is not shown", () => {
    const plan = bulkPlan(ACTIONS, [row("a", "scheduled"), row("b", "published")], "approve");
    expect(plan.shown).toEqual(["reject", "delete"]);
    expect(plan.primary).toBeUndefined();
    const ready = bulkPlan(ACTIONS, [row("a", "ready_to_schedule")], "approve");
    expect(ready.shown).toEqual(["schedule", "reject", "delete"]);
    expect(ready.primary).toBe("schedule");
  });

  it("rows without a stage (single-purpose lists) keep every action as before", () => {
    const plan = bulkPlan(["schedule"] as const, [row("a", null, true), row("b", null)], "schedule");
    expect(plan.shown).toEqual(["schedule"]);
    expect(plan.ids.schedule).toEqual(["a"]);
    expect(plan.primary).toBe("schedule");
    expect(bulkPlan(ACTIONS, [], "approve").shown).toEqual([...ACTIONS]);
  });
});
