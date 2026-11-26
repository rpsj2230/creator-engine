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
  return { ok: true, message: `Copied. Paste it into a new chat in ChatGPT, Gemini, Claude or Copilot, then paste the whole answer below. These ${clean.length} posts are kept for you for 3 days.` };
}

// The answers pasted back from a chat app (any number of parts at once).
export async function importBatchAnswers(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  const text = String(formData.get("answers") ?? "");
  if (text.trim().length < 20) return { ok: false, message: "Paste the chat app's answer first." };
  const { importAnswers } = await import("@/lib/content/batch");
  const result = await importAnswers(await createClient(), brand.id, text.slice(0, 400_000), "chat");
  revalidatePath("/", "layout");
  if (result.written.length === 0) {
    return { ok: false, message: result.skipped.length ? `Nothing was saved: ${result.skipped.slice(0, 4).join("; ")}.` : "No posts were found in that text. Paste the whole answer, including the [ and ] around it." };
  }
  const ready = result.written.filter((w) => w.status === "ready_for_approval").length;
  return {
    ok: true,
    message: `${result.written.length} post${result.written.length === 1 ? "" : "s"} saved: ${ready} ready for your approval${result.written.length - ready ? `, ${result.written.length - ready} under Fix and approve (the rules found points to check)` : ""}.${result.skipped.length ? ` Skipped: ${result.skipped.slice(0, 3).join("; ")}.` : ""}`,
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

// Step 1 of a writing batch: a campaign planned in a chat app, created here.
export async function createCampaignFromChat(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can do this." };
  const date = (v: FormDataEntryValue | null) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const from = date(formData.get("from"));
  const to = date(formData.get("to"));
  const name = String(formData.get("name") ?? "").trim();
  if (!from || !to || to < from) return { ok: false, message: "Choose the campaign's first and last day." };
  if (name.length < 2) return { ok: false, message: "Give the campaign a name." };
  const user = await getUser();
  const { campaignFromIdeas } = await import("@/lib/content/batch");
  const result = await campaignFromIdeas(await createClient(), brand, user.id, { name, brief: String(formData.get("brief") ?? "").trim(), from, to, text: String(formData.get("ideas") ?? "").slice(0, 200_000) });
  revalidatePath("/", "layout");
  return { ok: result.ok, message: result.message };
}
