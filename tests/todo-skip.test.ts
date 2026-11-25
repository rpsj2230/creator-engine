import { describe, expect, it } from "vitest";
import { applySkips, openTodos, skippedTodos, type OwnerTodo } from "@/lib/owner-todos-core";

const todo = (id: string, state: OwnerTodo["state"] = "todo"): OwnerTodo => ({ id, title: id, why: "", steps: [], state, priority: "normal" });

describe("skipping a to-do", () => {
  it("takes the latest choice per item (newest first)", () => {
    const rows = [
      { details: { id: "backup", skip: true } },
      { details: { id: "storage-cap", skip: false } },
      { details: { id: "storage-cap", skip: true } },
      { details: { id: "backup", skip: false } },
      { details: null },
    ];
    expect([...skippedTodos(rows)]).toEqual(["backup"]);
  });

  it("hides skipped items from the open count; done items stay done", () => {
    const todos = applySkips([todo("backup"), todo("storage-cap"), todo("voice", "done")], new Set(["backup", "voice"]));
    expect(todos.map((t) => t.state)).toEqual(["skipped", "todo", "done"]);
    expect(openTodos(todos)).toBe(1);
  });
});
