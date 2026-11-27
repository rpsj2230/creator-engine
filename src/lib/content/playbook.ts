import { LIBRARY } from "./library";
import { EXEMPLARS, HOOK_FORMULAS, STRUCTURES, type Category, type Exemplar } from "./templates";

// The writing playbook a brand actually uses: the built-in hook formulas,
// structures and posts, with the owner's own edits, switches and additions
// applied on top. The built-ins live in code and are never changed; a brand's
// changes are rows in `playbook_items` (migration 0024), each one either
// replacing a built-in of the same key or adding something new.
//
// Pure: it turns rows into the view the editor shows and the playbook the
// writer is given. Rows that cannot be read are ignored, so a bad row can never
// take the built-in content away.

export type HookFormula = { key: string; pattern: string; example: string };
export type PlaybookKind = "hook" | "structure" | "post";
export type PlaybookRow = { kind: string; key: string; data: unknown; enabled: boolean; created_at?: string | null };

// "built_in" = as shipped, "edited" = a built-in the owner changed, "custom" = the owner's own.
export type Origin = "built_in" | "edited" | "custom";
export type HookView = HookFormula & { origin: Origin; enabled: boolean };
export type StructureView = { format: string; steps: string[]; origin: "built_in" | "edited" };
export type PostView = Exemplar & {
  origin: Origin;
  enabled: boolean;
  // Given to the writer as a style reference (as well as being a stand-in).
  isExample: boolean;
};
export type PlaybookView = { hooks: HookView[]; structures: StructureView[]; posts: PostView[] };

export type Playbook = {
  hooks: HookFormula[];
  structures: Record<string, string[]>;
  // Style references for the writer.
  examples: Exemplar[];
  // Complete posts that can stand in when no AI model is available.
  library: Exemplar[];
};

export const PLAYBOOK_FORMATS = ["short_video", "carousel", "text", "image"] as const;
export const PLAYBOOK_LIMITS = { hook: 200, step: 220, steps: 10, title: 200, postHook: 500, script: 6000, caption: 2000, hashtags: 12 } as const;

const EXAMPLE_KEYS = new Set(EXEMPLARS.map((e) => e.key));
const text = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
};
const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

export function parseHook(data: unknown): { pattern: string; example: string } | null {
  const d = record(data);
  const pattern = text(d?.pattern, PLAYBOOK_LIMITS.hook);
  if (!pattern) return null;
  return { pattern, example: text(d?.example, PLAYBOOK_LIMITS.hook) ?? "" };
}

export function parseSteps(data: unknown): string[] | null {
  const raw = record(data)?.steps;
  if (!Array.isArray(raw)) return null;
  const steps = raw.map((s) => text(s, PLAYBOOK_LIMITS.step)).filter((s): s is string => s !== null);
  return steps.length >= 2 && steps.length <= PLAYBOOK_LIMITS.steps ? steps : null;
}

export function parsePost(data: unknown): (Omit<Exemplar, "key"> & { example: boolean }) | null {
  const d = record(data);
  if (!d) return null;
  const title = text(d.title, PLAYBOOK_LIMITS.title);
  const script = text(d.script, PLAYBOOK_LIMITS.script);
  if (!title || !script) return null;
  const category: Category = d.category === "ai" || d.category === "nri" ? d.category : "general";
  const format = (PLAYBOOK_FORMATS as readonly string[]).includes(String(d.format)) ? (d.format as Exemplar["format"]) : "short_video";
  const hashtags = Array.isArray(d.hashtags)
    ? d.hashtags.filter((h): h is string => typeof h === "string" && h.trim().length > 0).map((h) => h.trim().replace(/^#+/, "")).slice(0, PLAYBOOK_LIMITS.hashtags)
    : [];
  return {
    title,
    category,
    format,
    language: d.language === "Hindi" ? "Hindi" : "English",
    hook: text(d.hook, PLAYBOOK_LIMITS.postHook) ?? "",
    script,
    caption: text(d.caption, PLAYBOOK_LIMITS.caption) ?? "",
    hashtags,
    example: d.example !== false,
  };
}

const byCreated = (a: PlaybookRow, b: PlaybookRow) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.key.localeCompare(b.key);

// Everything the editor shows: each built-in with the owner's change applied,
// followed by the owner's own additions in the order they were added.
export function playbookView(rows: PlaybookRow[]): PlaybookView {
  const of = (kind: PlaybookKind) => new Map(rows.filter((r) => r.kind === kind).map((r) => [r.key, r]));

  const hookRows = of("hook");
  const hooks: HookView[] = HOOK_FORMULAS.map((h) => {
    const row = hookRows.get(h.key);
    const edited = row ? parseHook(row.data) : null;
    return { key: h.key, pattern: edited?.pattern ?? h.pattern, example: edited ? edited.example : h.example, origin: edited ? "edited" : "built_in", enabled: row ? row.enabled : true };
  });
  const builtInHooks = new Set(HOOK_FORMULAS.map((h) => h.key));
  for (const row of [...hookRows.values()].filter((r) => !builtInHooks.has(r.key)).sort(byCreated)) {
    const custom = parseHook(row.data);
    if (custom) hooks.push({ key: row.key, ...custom, origin: "custom", enabled: row.enabled });
  }

  const structureRows = of("structure");
  const structures: StructureView[] = PLAYBOOK_FORMATS.map((format) => {
    const row = structureRows.get(format);
    const edited = row && row.enabled ? parseSteps(row.data) : null;
    return { format, steps: edited ?? STRUCTURES[format] ?? [], origin: edited ? "edited" : "built_in" };
  });

  const postRows = of("post");
  const posts: PostView[] = LIBRARY.map((p) => {
    const row = postRows.get(p.key);
    const edited = row ? parsePost(row.data) : null;
    const base: Exemplar = edited ? { key: p.key, title: edited.title, category: edited.category, format: edited.format, language: edited.language, hook: edited.hook, script: edited.script, caption: edited.caption, hashtags: edited.hashtags } : p;
    return { ...base, origin: edited ? "edited" : "built_in", enabled: row ? row.enabled : true, isExample: EXAMPLE_KEYS.has(p.key) };
  });
  const builtInPosts = new Set(LIBRARY.map((p) => p.key));
  for (const row of [...postRows.values()].filter((r) => !builtInPosts.has(r.key)).sort(byCreated)) {
    const custom = parsePost(row.data);
    if (!custom) continue;
    const { example, ...post } = custom;
    posts.push({ key: row.key, ...post, origin: "custom", enabled: row.enabled, isExample: example });
  }

  return { hooks, structures, posts };
}

const plain = (p: PostView): Exemplar => ({ key: p.key, title: p.title, category: p.category, format: p.format, language: p.language, hook: p.hook, script: p.script, caption: p.caption, hashtags: p.hashtags });

// What the writer and the stand-in picker are given: only what is switched on.
export function buildPlaybook(rows: PlaybookRow[]): Playbook {
  const view = playbookView(rows);
  const live = view.posts.filter((p) => p.enabled);
  return {
    hooks: view.hooks.filter((h) => h.enabled).map(({ key, pattern, example }) => ({ key, pattern, example })),
    structures: Object.fromEntries(view.structures.map((s) => [s.format, s.steps])),
    examples: live.filter((p) => p.isExample).map(plain),
    library: live.map(plain),
  };
}

// The playbook with nothing changed (also what is used before migration 0024).
export const DEFAULT_PLAYBOOK: Playbook = buildPlaybook([]);

// A key for something the owner adds. Built-in keys never start with "custom-".
export function customKey(id: string): string {
  return `custom-${id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24)}`;
}

export const isBuiltInKey = (kind: PlaybookKind, key: string): boolean =>
  kind === "hook" ? HOOK_FORMULAS.some((h) => h.key === key) : kind === "post" ? LIBRARY.some((p) => p.key === key) : (PLAYBOOK_FORMATS as readonly string[]).includes(key);
