import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { narratorGender } from "@/lib/media/builtin-voices";
import { agreeWithNarrator } from "@/lib/media/hindi-gender";
import { lintDraft } from "./lint";
import { normalizeFormat } from "./templates";
import { importStatus } from "./batch-core";
import { withPillar } from "./pillar-fill";

// A post the owner adds for the reserve shelf, with no date and no AI. With
// words (typed, or pasted from ChatGPT): checked by the rules only and saved
// for approval; once approved its video is made and, having no date, it
// joins the shelf by itself. Without words: it waits for a ChatGPT script
// (Write with ChatGPT lists posts without a date), never for the app's AI.
export type OwnerPostInput = { title: string; format: string; pillarId: string | null; hook: string; script: string; caption: string; hashtags: string[] };

export async function createOwnerPost(db: SupabaseClient, brand: { id: string; primary_language?: string | null }, userId: string, input: OwnerPostInput): Promise<{ ok: boolean; message: string; id?: string }> {
  const language = brand.primary_language || "English";
  const base = await withPillar(db, { brand_id: brand.id, title: input.title, pillar_id: input.pillarId, hook: input.hook || null, caption: input.caption || null, hashtags: input.hashtags });
  const script = input.script.trim();
  if (script.length < 20) {
    const { data, error } = await db.from("content_items").insert({ ...base, format: input.format, language, status: "draft", created_by: userId }).select("id").single();
    if (error || !data) return { ok: false, message: error?.message ?? "The post could not be saved." };
    return { ok: true, id: data.id as string, message: "Saved without a script. Get it from ChatGPT under Posts → Write with ChatGPT (posts without a date are listed). The app's AI does not write it." };
  }
  const { data: kit } = await db.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle();
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const narrator = narratorGender(identity, language);
  const hook = (input.hook.trim() || script.split(/(?<=[.!?])\s/)[0] || "").slice(0, 300);
  const draft = {
    title: input.title,
    hook: agreeWithNarrator(hook, narrator, language),
    script: agreeWithNarrator(script, narrator, language),
    caption: input.caption.trim() || hook,
    hashtags: input.hashtags,
    mediaIds: [] as string[],
  };
  const lint = lintDraft(draft, { format: normalizeFormat(input.format.replace("_", " ")), language, hasSources: false, avoidWords: [...identity.avoidWords, ...identity.wordSwaps.map((w) => w.from)] });
  const words = lint.fixed;
  const status = importStatus(lint.score, lint.blocking);
  const issues = lint.issues.map((i) => i.message);
  const summary = `Written by you; checked by the rules only (no AI review): ${lint.score}/100.${issues.length ? ` Points: ${issues.slice(0, 6).join("; ")}` : ""}`.slice(0, 1500);
  const row = { ...base, format: input.format, language, status, hook: words.hook, script: words.script, caption: words.caption, hashtags: words.hashtags, quality_score: lint.score, quality_blocked: lint.blocking, quality_summary: summary, written_by: "owner", created_by: userId };
  let { data, error } = await db.from("content_items").insert(row).select("id").single();
  // The written_by column needs migration 0022; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /written_by/.test(error.message))) {
    const { written_by: _w, ...rest } = row;
    ({ data, error } = await db.from("content_items").insert(rest).select("id").single());
  }
  if (error || !data) return { ok: false, message: error?.message ?? "The post could not be saved." };
  const id = data.id as string;
  await db.from("content_versions").insert({ content_id: id, brand_id: brand.id, version: 1, title: input.title, hook: words.hook, script: words.script, caption: words.caption, author: "owner", note: "Written by the owner for the reserve shelf" });
  await db.from("content_reviews").insert({ content_id: id, brand_id: brand.id, attempt: 1, reviewer: "linter", model: "rules", score: lint.score, breakdown: {}, issues, blocking: lint.blocking });
  return {
    ok: true,
    id,
    message:
      status === "ready_for_approval"
        ? `Saved, checked by the rules: ${lint.score}/100. Approve it (Needs me, or below under Waiting for your approval); its video is then made and it joins the shelf by itself.`
        : `Saved, but the rules found points to fix (${lint.score}/100): ${issues.slice(0, 2).join("; ")}. Open it to correct the words, or approve it as it is.`,
  };
}
