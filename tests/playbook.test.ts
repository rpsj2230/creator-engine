import { describe, expect, it } from "vitest";
import { buildPlaybook, customKey, DEFAULT_PLAYBOOK, isBuiltInKey, parseHook, parsePost, parseSteps, playbookView, type PlaybookRow } from "@/lib/content/playbook";
import { LIBRARY } from "@/lib/content/library";
import { EXEMPLARS, exemplarsFor, HOOK_FORMULAS, hookFormulasFor, scaffoldText, STRUCTURES } from "@/lib/content/templates";
import { pickLibraryPost, standIn } from "@/lib/content/fallback";
import { evergreenBrief } from "@/lib/content/evergreen";

const row = (kind: string, key: string, data: unknown, enabled = true, created_at = "2026-01-01T00:00:00Z"): PlaybookRow => ({ kind, key, data, enabled, created_at });
const post = (over: Record<string, unknown> = {}) => ({
  title: "My own post",
  category: "ai",
  format: "short_video",
  language: "English",
  hook: "A hook of my own.",
  script: "My own script, written by the owner, with enough words to be a real post.",
  caption: "Save this.",
  hashtags: ["mine", "#tagged", "third"],
  ...over,
});

describe("with no changes", () => {
  it("is exactly the built-in playbook", () => {
    expect(DEFAULT_PLAYBOOK.hooks).toEqual(HOOK_FORMULAS);
    expect(DEFAULT_PLAYBOOK.structures).toEqual(STRUCTURES);
    expect(DEFAULT_PLAYBOOK.examples).toEqual(EXEMPLARS);
    expect(DEFAULT_PLAYBOOK.library).toEqual(LIBRARY);
    const view = playbookView([]);
    expect(view.hooks.every((h) => h.origin === "built_in" && h.enabled)).toBe(true);
    expect(view.posts.filter((p) => p.isExample).map((p) => p.key)).toEqual(EXEMPLARS.map((e) => e.key));
  });
});

describe("hook formulas", () => {
  const key = HOOK_FORMULAS[0].key;
  it("lets the owner edit a built-in, and keeps its place in the list", () => {
    const view = playbookView([row("hook", key, { pattern: "My better formula for [topic].", example: "Mine." })]);
    expect(view.hooks[0]).toMatchObject({ key, pattern: "My better formula for [topic].", example: "Mine.", origin: "edited", enabled: true });
    expect(view.hooks).toHaveLength(HOOK_FORMULAS.length);
  });
  it("switches a built-in off without changing its words", () => {
    const rows = [row("hook", key, {}, false)];
    expect(playbookView(rows).hooks[0]).toMatchObject({ pattern: HOOK_FORMULAS[0].pattern, origin: "built_in", enabled: false });
    expect(buildPlaybook(rows).hooks.map((h) => h.key)).not.toContain(key);
    expect(buildPlaybook(rows).hooks).toHaveLength(HOOK_FORMULAS.length - 1);
  });
  it("adds the owner's own formulas after the built-ins, oldest first", () => {
    const rows = [
      row("hook", "custom-b", { pattern: "Second custom formula." }, true, "2026-02-02T00:00:00Z"),
      row("hook", "custom-a", { pattern: "First custom formula.", example: "x" }, true, "2026-02-01T00:00:00Z"),
    ];
    const hooks = playbookView(rows).hooks;
    expect(hooks.slice(-2).map((h) => [h.key, h.origin])).toEqual([["custom-a", "custom"], ["custom-b", "custom"]]);
    expect(buildPlaybook(rows).hooks).toHaveLength(HOOK_FORMULAS.length + 2);
  });
  it("ignores a row it cannot read, so a bad row never removes built-in content", () => {
    const rows = [row("hook", key, { pattern: 42 }), row("hook", "custom-bad", "nonsense"), row("hook", "custom-empty", { pattern: "   " })];
    expect(buildPlaybook(rows).hooks).toEqual(HOOK_FORMULAS);
  });
});

describe("structures", () => {
  it("replaces one format's steps and leaves the others", () => {
    const pb = buildPlaybook([row("structure", "carousel", { steps: ["Open with the hook.", "One idea per slide.", "Close with a question."] })]);
    expect(pb.structures.carousel).toEqual(["Open with the hook.", "One idea per slide.", "Close with a question."]);
    expect(pb.structures.short_video).toEqual(STRUCTURES.short_video);
    expect(playbookView([row("structure", "carousel", { steps: ["a b", "c d"] })]).structures.find((s) => s.format === "carousel")?.origin).toBe("edited");
  });
  it("falls back to the built-in for a structure that is too short or unreadable", () => {
    expect(buildPlaybook([row("structure", "text", { steps: ["only one"] })]).structures.text).toEqual(STRUCTURES.text);
    expect(buildPlaybook([row("structure", "text", { steps: "no" })]).structures.text).toEqual(STRUCTURES.text);
    expect(parseSteps({ steps: ["a", " ", "b"] })).toEqual(["a", "b"]);
  });
});

describe("posts", () => {
  const example = EXEMPLARS[0];
  const other = LIBRARY.find((p) => !EXEMPLARS.some((e) => e.key === p.key))!;

  it("applies an edit to a built-in post in both the examples and the library", () => {
    const pb = buildPlaybook([row("post", example.key, post({ title: "Edited title" }))]);
    expect(pb.examples.find((p) => p.key === example.key)?.title).toBe("Edited title");
    expect(pb.library.find((p) => p.key === example.key)?.title).toBe("Edited title");
    expect(pb.library).toHaveLength(LIBRARY.length);
  });
  it("cleans hashtags and defaults unknown fields safely", () => {
    const parsed = parsePost(post({ category: "weird", format: "hologram", language: "Klingon" }))!;
    expect(parsed).toMatchObject({ category: "general", format: "short_video", language: "English", hashtags: ["mine", "tagged", "third"], example: true });
    expect(parsePost({ title: "No script" })).toBeNull();
    expect(parsePost(null)).toBeNull();
  });
  it("removes a switched-off post from everything that would use it", () => {
    const pb = buildPlaybook([row("post", example.key, {}, false), row("post", other.key, {}, false)]);
    expect(pb.examples.map((p) => p.key)).not.toContain(example.key);
    expect(pb.library.map((p) => p.key)).not.toContain(example.key);
    expect(pb.library.map((p) => p.key)).not.toContain(other.key);
    expect(pb.library).toHaveLength(LIBRARY.length - 2);
  });
  it("keeps a built-in library post out of the examples even when edited", () => {
    const pb = buildPlaybook([row("post", other.key, post({ example: true }))]);
    expect(pb.examples.map((p) => p.key)).not.toContain(other.key);
    expect(pb.library.find((p) => p.key === other.key)?.title).toBe("My own post");
  });
  it("adds the owner's own post to the library, and to the examples only if chosen", () => {
    const both = buildPlaybook([row("post", "custom-1", post())]);
    expect(both.library.at(-1)?.key).toBe("custom-1");
    expect(both.examples.at(-1)?.key).toBe("custom-1");
    const libraryOnly = buildPlaybook([row("post", "custom-1", post({ example: false }))]);
    expect(libraryOnly.library.at(-1)?.key).toBe("custom-1");
    expect(libraryOnly.examples.map((p) => p.key)).not.toContain("custom-1");
    expect(playbookView([row("post", "custom-1", post())]).posts.at(-1)).toMatchObject({ origin: "custom", isExample: true, enabled: true });
  });
});

describe("keys", () => {
  it("makes safe keys for the owner's items that cannot collide with built-ins", () => {
    const key = customKey("3F2504E0-4F89-11D3-9A0C-0305E82C3301");
    expect(key).toMatch(/^custom-[a-z0-9]{1,24}$/);
    expect(isBuiltInKey("hook", key)).toBe(false);
    expect(isBuiltInKey("hook", HOOK_FORMULAS[0].key)).toBe(true);
    expect(isBuiltInKey("post", LIBRARY[0].key)).toBe(true);
    expect(isBuiltInKey("structure", "carousel")).toBe(true);
    expect([...HOOK_FORMULAS.map((h) => h.key), ...LIBRARY.map((p) => p.key)].some((k) => k.startsWith("custom-"))).toBe(false);
  });
  it("reads a hook with or without an example", () => {
    expect(parseHook({ pattern: " A formula. " })).toEqual({ pattern: "A formula.", example: "" });
    expect(parseHook({ example: "only" })).toBeNull();
  });
});

describe("the writer uses the brand's playbook", () => {
  it("offers only the brand's hook formulas and follows its structure", () => {
    const pb = buildPlaybook([
      ...HOOK_FORMULAS.map((h) => row("hook", h.key, {}, false)),
      row("hook", "custom-only", { pattern: "The only formula left for [topic].", example: "" }),
      row("structure", "short_video", { steps: ["Start with a story.", "Give the lesson."] }),
    ]);
    const text = scaffoldText("short_video", "any topic", pb);
    expect(text).toContain("1. Start with a story.\n2. Give the lesson.");
    expect(text).toContain("- The only formula left for [topic].");
    expect(text).not.toContain(HOOK_FORMULAS[0].pattern);
    expect(text).not.toContain('(e.g. "")');
  });
  it("leaves the hook guidance out when every formula is switched off", () => {
    const pb = buildPlaybook(HOOK_FORMULAS.map((h) => row("hook", h.key, {}, false)));
    expect(hookFormulasFor("x", 4, pb.hooks)).toEqual([]);
    const text = scaffoldText("carousel", "x", pb);
    expect(text).toContain("Proven structure to follow:");
    expect(text).not.toContain("Hook formulas");
  });
  it("is unchanged for a brand with no edits", () => {
    expect(scaffoldText("text", "a topic", DEFAULT_PLAYBOOK)).toBe(scaffoldText("text", "a topic"));
    expect(exemplarsFor("AI & Automation", "short_video", "English", 2, DEFAULT_PLAYBOOK.examples)).toEqual(exemplarsFor("AI & Automation", "short_video", "English", 2));
  });
  it("picks style examples from the brand's own set", () => {
    const mine = { key: "custom-1", title: "Mine", category: "ai" as const, format: "short_video" as const, language: "English" as const, hook: "h", script: "s", caption: "c", hashtags: [] };
    expect(exemplarsFor("AI & Automation", "short_video", "English", 2, [mine]).map((e) => e.key)).toEqual(["custom-1"]);
    expect(exemplarsFor("AI & Automation", "short_video", "English", 2, [])).toEqual([]);
  });
  it("carries the playbook on an evergreen brief", () => {
    const pb = buildPlaybook([]);
    expect(evergreenBrief({ title: "T", pillarName: "AI", format: "short_video", language: "English", playbook: pb }).playbook).toBe(pb);
  });
});

describe("the stand-in uses the brand's library", () => {
  const base = { pillarName: "AI & Automation", format: "short_video", language: "English", usedTitles: [] as string[] };
  it("never picks a post the owner switched off, and uses an edited one as edited", () => {
    const first = pickLibraryPost(base)!;
    const withoutFirst = buildPlaybook([row("post", first.key, {}, false)]);
    expect(pickLibraryPost({ ...base, library: withoutFirst.library })?.key).not.toBe(first.key);
    const edited = buildPlaybook([row("post", first.key, post({ title: "Edited by the owner", category: first.category }))]);
    expect(pickLibraryPost({ ...base, library: edited.library })).toMatchObject({ key: first.key, title: "Edited by the owner" });
  });
  it("returns nothing from an empty library rather than falling back to the built-ins", () => {
    expect(pickLibraryPost({ ...base, library: [] })).toBeNull();
    expect(standIn({ ...base, research: [], dateLabel: "1 Jan", library: [] })).toBeNull();
  });
});
