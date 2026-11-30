import { describe, expect, it } from "vitest";
import { addedTodos, applySkips, markedDoneTodos, openTodos, skippedTodos, todoChoices, type OwnerTodo } from "@/lib/owner-todos-core";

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

describe("optional to-dos: skip, or add to my to-do", () => {
  it("adds an optional item to the to-do (it then counts), and Remove puts it back", () => {
    const added = addedTodos([{ details: { id: "coverr", skip: false, add: true } }]);
    const todos = applySkips([todo("coverr", "optional"), todo("voice", "optional")], new Set(), added);
    expect(todos.map((t) => [t.state, t.optional])).toEqual([["todo", true], ["optional", true]]);
    expect(openTodos(todos)).toBe(1);
    const removed = addedTodos([{ details: { id: "coverr", skip: false, add: false } }, { details: { id: "coverr", skip: false, add: true } }]);
    expect(applySkips([todo("coverr", "optional")], new Set(), removed)[0].state).toBe("optional");
  });

  it("skips an optional item; Show again returns it as optional", () => {
    const rows = [{ details: { id: "voice", skip: true } }];
    expect(applySkips([todo("voice", "optional")], skippedTodos(rows), addedTodos(rows))[0]).toMatchObject({ state: "skipped", optional: true });
    const again = [{ details: { id: "voice", skip: false } }, ...rows];
    expect(applySkips([todo("voice", "optional")], skippedTodos(again), addedTodos(again))[0].state).toBe("optional");
  });

  it("a done item stays done whatever was chosen", () => {
    expect(applySkips([todo("coverr", "done")], new Set(["coverr"]), new Set(["coverr"]))[0].state).toBe("done");
  });
});

describe("Mark as done", () => {
  const todo = (id: string, state: OwnerTodo["state"] = "todo"): OwnerTodo => ({ id, title: id, why: "", steps: [], state, priority: "normal" });
  it("closes a to-do the owner finished; Show again (the latest choice) brings it back", () => {
    const rows = [{ details: { id: "results-instagram", done: true } }];
    const done = markedDoneTodos(rows);
    const out = applySkips([todo("results-instagram"), todo("backup")], new Set(), new Set(), done);
    expect(out[0]).toMatchObject({ state: "done", markedDone: true });
    expect(out[1].state).toBe("todo");
    expect(openTodos(out)).toBe(1);
    // Newest first: "Show again" after "Mark as done".
    expect(todoChoices([{ details: { id: "results-instagram", skip: false } }, ...rows]).get("results-instagram")).toBeUndefined();
  });
  it("a to-do the app already sees done stays done without a mark", () => {
    const out = applySkips([todo("voice", "done")], new Set(["voice"]), new Set(), new Set(["voice"]));
    expect(out[0].state).toBe("done");
    expect(out[0].markedDone).toBeUndefined();
  });
});

