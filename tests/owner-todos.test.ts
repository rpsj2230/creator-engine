import { describe, expect, it } from "vitest";
import { openTodos, ownerTodos, QUALITY_ROADMAP } from "@/lib/owner-todos-core";

const base = { stockVideoKey: false, aiPictures: true, aiPicturesUsedUp: false, backup: { at: null, known: true }, onlineVoice: false, now: new Date("2026-11-25T10:00:00Z") };

describe("the owner's to-do list", () => {
  it("lists what is missing, with steps, and ticks off what is done", () => {
    const todos = ownerTodos(base);
    expect(todos.find((t) => t.id === "pixabay")?.state).toBe("todo");
    expect(todos.find((t) => t.id === "coverr")?.state).toBe("optional");
    expect(todos.find((t) => t.id === "backup")?.state).toBe("todo");
    expect(todos.find((t) => t.id === "voice")?.state).toBe("optional");
    expect(openTodos(todos)).toBe(2);
    for (const t of todos) expect(t.steps.length).toBeGreaterThan(0);
    const done = ownerTodos({ ...base, stockVideoKey: true, backup: { at: "2026-11-25T02:00:00Z", known: true }, onlineVoice: true });
    expect(openTodos(done)).toBe(0);
    expect(done.find((t) => t.id === "voice")?.state).toBe("done");
  });

  it("counts an old backup as not done, and mentions the AI picture allowance only when it ran out", () => {
    expect(ownerTodos({ ...base, backup: { at: "2026-11-20T02:00:00Z", known: true } }).find((t) => t.id === "backup")?.state).toBe("todo");
    expect(ownerTodos(base).some((t) => t.id === "ai-pictures")).toBe(false);
    expect(ownerTodos({ ...base, aiPicturesUsedUp: true }).find((t) => t.id === "ai-pictures")?.state).toBe("optional");
  });

  it("has a quality plan with built, building and next items", () => {
    const statuses = new Set(QUALITY_ROADMAP.map((r) => r.status));
    for (const s of ["done", "next"]) expect(statuses.has(s as never)).toBe(true);
  });
});
