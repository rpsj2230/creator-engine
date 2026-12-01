"use server";

import { revalidatePath } from "next/cache";
import { getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

const ID = /^[0-9a-f-]{36}$/i;

// A part copied into a chat app: its posts are kept for the owner for three
// days (nothing else writes them meanwhile).
export async function claimBatchPart(ids: string[]): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  const clean = [...new Set(ids.filter((id) => ID.test(id)))].slice(0, 50);
  const user = await getUser();
  const { claimPosts } = await import("@/lib/content/batch");
  await claimPosts(await createClient(), brand.id, user.id, clean);
  return { ok: true, message: `Copied. Paste it into a new chat in ChatGPT (or Gemini, Claude, Copilot), then paste its whole reply below. These ${clean.length} posts are kept for you for 3 days.` };
}

// The answers pasted back from a chat app (any number of parts at once).
export async function importBatchAnswers(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  const text = String(formData.get("answers") ?? "");
  if (text.trim().length < 20) return { ok: false, message: "Paste ChatGPT's reply first." };
  const { importAnswers } = await import("@/lib/content/batch");
  const user = await getUser();
  const result = await importAnswers(await createClient(), brand.id, text.slice(0, 400_000), "chat", { again: formData.get("again") === "1", fix: formData.get("fix") === "1", actorId: user.id });
  revalidatePath("/", "layout");
  if (result.written.length === 0) {
    return { ok: false, message: result.skipped.length ? `Nothing was saved: ${result.skipped.slice(0, 4).join("; ")}.` : "No scripts were found in that text. Paste ChatGPT's whole reply, including the [ and ] around it." };
  }
  const ready = result.written.filter((w) => w.status === "ready_for_approval").length;
  return {
    ok: true,
    message: `Scripts saved for ${result.written.length} post${result.written.length === 1 ? "" : "s"}: ${ready} ready for your approval${result.written.length - ready ? `, ${result.written.length - ready} under Fix and approve (the rules found points to check)` : ""}.${result.skipped.length ? ` Skipped: ${result.skipped.slice(0, 3).join("; ")}.` : ""}`,
  };
}

// The GitHub worker's open model on or off (its row under AI Gateway →
// Providers). The rest of the writing choice is kept.
export async function setWorkerActive(active: boolean): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  const user = await getUser();
  const supabase = await createClient();
  const { readWritingMode } = await import("@/lib/content/batch");
  const { WRITING_MODE_ACTION } = await import("@/lib/content/batch-core");
  const mode = await readWritingMode(supabase, brand.id);
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: WRITING_MODE_ACTION, entity_type: "brand", entity_id: brand.id, details: { ...mode, worker: active } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: active
      ? "GitHub worker on: each night it writes English posts due within 7 days that still have no words. They wait for your approval like any post."
      : "GitHub worker off.",
  };
}

// A chat-written campaign's ideas, pasted back on its page: its posts are
// created on the shared calendar.
export async function addIdeasFromChat(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  const id = String(formData.get("campaign_id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "That campaign was not found." };
  const supabase = await createClient();
  const { data: campaign } = await supabase.from("campaigns").select("id, name, starts_on, ends_on").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!campaign) return { ok: false, message: "That campaign was not found." };
  const user = await getUser();
  const text = String(formData.get("ideas") ?? "").slice(0, 200_000);
  // "Start again": the campaign's posts not approved yet make way for the new
  // topics. Removed only once the reply is known to hold topics, so a wrong
  // paste never leaves the campaign empty.
  let removed = 0;
  if (formData.get("replace") === "1") {
    const { parseIdeas } = await import("@/lib/content/plan-core");
    if (parseIdeas(text).length === 0) {
      return { ok: false, message: "No topics found in what you pasted, so nothing was replaced. Copy ChatGPT's whole reply (the list in [ ] brackets) and paste it again." };
    }
    const { data: gone, error } = await supabase
      .from("content_items")
      .delete()
      .eq("brand_id", brand.id)
      .eq("campaign_id", id)
      .in("status", REPLACEABLE)
      .select("id");
    if (error) return { ok: false, message: `The old posts could not be removed, so nothing was changed: ${error.message}` };
    removed = (gone ?? []).length;
  }
  const { postsFromIdeas } = await import("@/lib/content/batch");
  const result = await postsFromIdeas(supabase, brand, user.id, campaign as { id: string; name: string; starts_on: string | null; ends_on: string | null }, text);
  revalidatePath("/", "layout");
  const lead = removed > 0 ? `Removed ${removed} old post${removed === 1 ? "" : "s"}. ` : "";
  return { ok: result.ok, message: `${lead}${result.message}` };
}

// Posts that "Start again" may replace: not approved by the owner yet.
const REPLACEABLE = ["draft", "in_review", "ready_for_approval", "needs_revision"];
