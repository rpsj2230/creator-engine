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
