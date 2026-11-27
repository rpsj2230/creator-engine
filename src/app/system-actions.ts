"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand } from "@/lib/brand";
import { startSelfTest } from "@/lib/self-test";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

const go = (kind: "notice" | "error", message: string): never => redirect(`/system-check?${kind}=${encodeURIComponent(message)}`);

// Starts the start-to-end test for the brand the owner is on: one video post
// and one carousel from the ready-made library. The posts are real, wait for
// approval, and are made by the same workers as any other post.
export async function runSelfTest() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can run the test.");
  if (!adminConfigured()) go("error", "The server is missing SUPABASE_SECRET_KEY, so the test cannot run.");
  const admin = createAdminClient();
  const { data: row } = await admin.from("brands").select("id, created_by, primary_language").eq("id", brand.id).maybeSingle();
  if (!row) go("error", "The brand could not be read.");
  const result = await startSelfTest(admin, row as { id: string; created_by: string; primary_language: string | null });
  revalidatePath("/", "layout");
  const kind = (format: string) => (format === "short_video" ? "video" : format === "footage" ? "edited from sample footage" : "carousel");
  const made = result.created.map((c) => `“${c.title}” (${kind(c.format)})`).join(", ");
  if (result.created.length === 0) go("error", result.notes.join(" ") || "Nothing was started.");
  go("notice", `Test started: ${made} ${result.created.length === 1 ? "is" : "are"} now in Posts, awaiting your approval. The voiceover is ready at once; the video and the slide images arrive within a few minutes. Press “Check again” to watch the steps below turn green. ${result.notes.join(" ")}`.trim());
}

// Asks the worker to install every voice engine and check that each one can
// record. The result appears on this page a few minutes later.
export async function checkVoiceEngines() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can start this check.");
  const { startVoiceCheck } = await import("@/lib/worker-dispatch");
  const result = await startVoiceCheck();
  if (!result.started) go("error", result.reason ?? "The check could not be started.");
  go("notice", "The voice check has started on the worker. It installs every voice engine and records a sentence with each, which takes about five minutes. Then press “Check again”: the result is under “5. Writing, voice, video and slides”.");
}
