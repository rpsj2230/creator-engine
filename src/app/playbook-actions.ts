"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getActiveBrand, getUser } from "@/lib/brand";
import { lintDraft } from "@/lib/content/lint";
import { customKey, isBuiltInKey, PLAYBOOK_FORMATS, PLAYBOOK_LIMITS, type PlaybookKind } from "@/lib/content/playbook";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";

// The owner's edits to the writing playbook. Built-in content is never changed:
// every action here writes, switches or removes a row in `playbook_items`.

const PAGES = { playbook: "/brain/playbook", evergreen: "/brain/evergreen" } as const;
type Page = keyof typeof PAGES;
const pageOf = (formData: FormData): Page => (formData.get("return_to") === "evergreen" ? "evergreen" : "playbook");
const go = (page: Page, kind: "notice" | "error", message: string, anchor = ""): never =>
  redirect(`${PAGES[page]}?${kind}=${encodeURIComponent(message)}${anchor ? `#${anchor}` : ""}`);

const KEY = /^[a-z0-9_-]{1,80}$/;
const NEEDS_MIGRATION = "To edit the playbook, run migration 0024_playbook_and_post_music.sql in Supabase first.";

async function ownerContext(): Promise<{ ok: true; brandId: string; userId: string; supabase: Awaited<ReturnType<typeof createClient>> } | { ok: false; error: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, error: "Only the brand owner can change the playbook." };
  const supabase = await createClient();
  if (!(await tableReady(supabase, "playbook_items"))) return { ok: false, error: NEEDS_MIGRATION };
  const user = await getUser();
  return { ok: true, brandId: brand.id, userId: user.id, supabase };
}

function refresh() {
  revalidatePath(PAGES.playbook);
  revalidatePath(PAGES.evergreen);
}

// ------------------------------------------------------------------ hooks
const hookInput = z.object({
  key: z.string().trim().regex(KEY).optional().or(z.literal("")),
  pattern: z.string().trim().min(8, "Write the formula, for example: Stop doing [habit]. Start doing [better habit].").max(PLAYBOOK_LIMITS.hook),
  example: z.string().trim().max(PLAYBOOK_LIMITS.hook),
});

export async function saveHook(formData: FormData) {
  const parsed = hookInput.safeParse({ key: formData.get("key") ?? "", pattern: formData.get("pattern") ?? "", example: formData.get("example") ?? "" });
  if (!parsed.success) go("playbook", "error", parsed.error.issues[0].message, "hooks");
  const input = parsed.data!;
  const ctx = await ownerContext();
  if (!ctx.ok) go("playbook", "error", ctx.error, "hooks");
  const { brandId, userId, supabase } = ctx as Extract<typeof ctx, { ok: true }>;
  const key = input.key || customKey(randomUUID());
  // `enabled` is left out, so saving an edit never switches an item back on.
  const { error } = await supabase
    .from("playbook_items")
    .upsert({ brand_id: brandId, kind: "hook", key, data: { pattern: input.pattern, example: input.example }, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "brand_id,kind,key" });
  if (error) go("playbook", "error", error.message, "hooks");
  refresh();
  go("playbook", "notice", input.key ? "Hook formula saved." : "Hook formula added. It will be offered on new briefs.", "hooks");
}

// ------------------------------------------------------------------ structures
export async function saveStructure(formData: FormData) {
  const format = String(formData.get("format") ?? "");
  if (!(PLAYBOOK_FORMATS as readonly string[]).includes(format)) go("playbook", "error", "Unknown format.", "structures");
  const steps = String(formData.get("steps") ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(\d+[.)]|[-•*])\s*/, "").trim())
    .filter(Boolean);
  if (steps.length < 2) go("playbook", "error", "A structure needs at least two steps, one per line.", "structures");
  if (steps.length > PLAYBOOK_LIMITS.steps) go("playbook", "error", `Keep a structure to ${PLAYBOOK_LIMITS.steps} steps or fewer.`, "structures");
  if (steps.some((s) => s.length > PLAYBOOK_LIMITS.step)) go("playbook", "error", `Keep each step under ${PLAYBOOK_LIMITS.step} characters.`, "structures");
  const ctx = await ownerContext();
  if (!ctx.ok) go("playbook", "error", ctx.error, "structures");
  const { brandId, userId, supabase } = ctx as Extract<typeof ctx, { ok: true }>;
  const { error } = await supabase
    .from("playbook_items")
    .upsert({ brand_id: brandId, kind: "structure", key: format, data: { steps }, enabled: true, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "brand_id,kind,key" });
  if (error) go("playbook", "error", error.message, "structures");
  refresh();
  go("playbook", "notice", "Structure saved. New drafts will follow it.", "structures");
}

// ------------------------------------------------------------------ switch / reset
const itemRef = z.object({ kind: z.enum(["hook", "structure", "post"]), key: z.string().regex(KEY) });
const anchorFor = (kind: PlaybookKind, page: Page) => (kind === "hook" ? "hooks" : kind === "structure" ? "structures" : page === "evergreen" ? "library" : "examples");

// Switches a hook formula or a post on or off without changing its words.
export async function togglePlaybookItem(formData: FormData) {
  const page = pageOf(formData);
  const ref = itemRef.safeParse({ kind: formData.get("kind"), key: formData.get("key") });
  if (!ref.success || ref.data.kind === "structure") go(page, "error", "That item cannot be switched off.");
  const { kind, key } = ref.data!;
  const enabled = formData.get("enabled") === "1";
  const ctx = await ownerContext();
  if (!ctx.ok) go(page, "error", ctx.error, anchorFor(kind, page));
  const { brandId, userId, supabase } = ctx as Extract<typeof ctx, { ok: true }>;
  // `data` is left out: a built-in keeps its own words, an edit keeps the owner's.
  const { error } = await supabase
    .from("playbook_items")
    .upsert({ brand_id: brandId, kind, key, enabled, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "brand_id,kind,key" });
  if (error) go(page, "error", error.message, anchorFor(kind, page));
  refresh();
  go(page, "notice", enabled ? "Switched on." : "Switched off. It will no longer be used.", anchorFor(kind, page));
}

// Removes the brand's row: a built-in goes back to how it shipped, and one of
// the owner's own items is deleted.
export async function resetPlaybookItem(formData: FormData) {
  const page = pageOf(formData);
  const ref = itemRef.safeParse({ kind: formData.get("kind"), key: formData.get("key") });
  if (!ref.success) go(page, "error", "Unknown item.");
  const { kind, key } = ref.data!;
  const ctx = await ownerContext();
  if (!ctx.ok) go(page, "error", ctx.error, anchorFor(kind, page));
  const { brandId, supabase } = ctx as Extract<typeof ctx, { ok: true }>;
  const { error } = await supabase.from("playbook_items").delete().eq("brand_id", brandId).eq("kind", kind).eq("key", key);
  if (error) go(page, "error", error.message, anchorFor(kind, page));
  refresh();
  go(page, "notice", isBuiltInKey(kind, key) ? "Restored to the built-in version." : "Deleted.", anchorFor(kind, page));
}

// ------------------------------------------------------------------ posts
const postInput = z.object({
  key: z.string().trim().regex(KEY).optional().or(z.literal("")),
  title: z.string().trim().min(3, "Give the post a title.").max(PLAYBOOK_LIMITS.title),
  category: z.enum(["ai", "nri", "general"]),
  format: z.enum(PLAYBOOK_FORMATS),
  language: z.enum(["English", "Hindi"]),
  hook: z.string().trim().max(PLAYBOOK_LIMITS.postHook),
  script: z.string().trim().min(1, "Write the script.").max(PLAYBOOK_LIMITS.script, `Keep the script under ${PLAYBOOK_LIMITS.script} characters.`),
  caption: z.string().trim().max(PLAYBOOK_LIMITS.caption),
  hashtags: z.string().trim().max(600),
});

export type SavePostState = { error: string } | null;

// Saves an edited or new post. It must clear the same automatic quality checks
// as a generated post, because it is used as a style reference and can be
// scheduled as it stands. On a problem it returns the reason (the form keeps
// what was typed); on success it goes back to the page it came from.
export async function savePost(_prev: SavePostState, formData: FormData): Promise<SavePostState> {
  const page = pageOf(formData);
  const parsed = postInput.safeParse({
    key: formData.get("key") ?? "",
    title: formData.get("title") ?? "",
    category: formData.get("category") ?? "general",
    format: formData.get("format") ?? "short_video",
    language: formData.get("language") ?? "English",
    hook: formData.get("hook") ?? "",
    script: formData.get("script") ?? "",
    caption: formData.get("caption") ?? "",
    hashtags: formData.get("hashtags") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const input = parsed.data;
  const hashtags = input.hashtags.split(/[\s,]+/).map((h) => h.replace(/^#+/, "").trim()).filter(Boolean).slice(0, PLAYBOOK_LIMITS.hashtags);

  const lint = lintDraft({ hook: input.hook, script: input.script, caption: input.caption, hashtags, mediaIds: [] }, { format: input.format, language: input.language, hasSources: false });
  const mustFix = lint.issues.filter((i) => i.severity === "block");
  if (mustFix.length > 0) return { error: `Not saved. Fix first: ${mustFix.map((i) => i.message).join(" ")}` };

  const ctx = await ownerContext();
  if (!ctx.ok) return { error: ctx.error };
  const { brandId, userId, supabase } = ctx;
  const isNew = !input.key;
  const key = input.key || customKey(randomUUID());
  const data = {
    title: input.title,
    category: input.category,
    format: input.format,
    language: input.language,
    hook: lint.fixed.hook,
    script: lint.fixed.script,
    caption: lint.fixed.caption,
    hashtags: lint.fixed.hashtags,
    // Whether the writer is shown this post as a style reference. Built-in
    // posts keep their own role, so this only matters for the owner's posts.
    example: formData.get("example") === "on" || formData.get("example") === "1",
  };
  const { error } = await supabase
    .from("playbook_items")
    .upsert({ brand_id: brandId, kind: "post", key, data, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "brand_id,kind,key" });
  if (error) return { error: error.message };
  refresh();
  const improve = lint.issues.filter((i) => i.severity === "warn").map((i) => i.message);
  return go(page, "notice", `${isNew ? "Post added." : "Post saved."}${improve.length > 0 ? ` Worth improving: ${improve.join(" ")}` : ""}`, page === "evergreen" ? "library" : "examples");
}
