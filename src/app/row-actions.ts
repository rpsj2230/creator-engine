"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adminConfigured } from "@/lib/supabase/admin";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { enqueue } from "@/lib/content/queue";
import { queuePublishing } from "@/lib/social/queue-publishing";
import { readAutoSchedule } from "@/lib/content/default-channels-server";

// One post's buttons in a list (Schedule, Approve, Reject, Rewrite). They
// answer with a message instead of reloading the page, so the owner stays
// where they are in the list and goes on to the next post.

export type RowResult = { ok: boolean; message: string };

const ID = /^[0-9a-f-]{36}$/i;
const short = (title: unknown) => `“${String(title ?? "").slice(0, 70)}”`;

async function owner() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return null;
  return { brand, supabase: await createClient() };
}

function publishSoon(id: string, count: number) {
  after(async () => {
    try {
      const { processPublishQueue } = await import("@/lib/social/publish");
      await processPublishQueue(Math.max(1, count), { contentId: id });
    } catch (error) {
      console.error(`publish now ${id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  });
}

export async function scheduleRow(id: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can schedule publishing." };
  const result = await queuePublishing(ctx.supabase, ctx.brand, id, "auto");
  if (!result.ok) return { ok: false, message: result.message };
  if (result.runNow) publishSoon(id, result.count);
  revalidatePath("/", "layout");
  return { ok: true, message: result.message };
}

export async function approveRow(id: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can approve posts." };
  const { brand, supabase } = ctx;
  const { data, error } = await supabase.from("content_items").update({ status: "approved" }).eq("id", id).eq("brand_id", brand.id).select("title").maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!data) return { ok: false, message: "That post was not found." };
  const user = await getUser();
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: "content.approved", entity_type: "content_item", details: { count: 1, ids: [id] } });
  // Step 2: the video (and slides) are made now, from the approved script.
  const { startBuildOnApproval } = await import("@/lib/media/build-on-approval");
  const building = await startBuildOnApproval([id]);
  let note = building
    ? " Its video is being made now (usually within 30 minutes); it then appears under Ready to schedule for you to watch and schedule."
    : " Watch the finished video, then schedule it (Needs me → Ready to schedule).";
  if (await readAutoSchedule(supabase, brand.id)) {
    const result = await queuePublishing(supabase, brand, id, "auto");
    note = result.ok ? ` ${result.message}` : ` Not scheduled yet: ${result.message}`;
    if (result.ok && result.runNow) publishSoon(id, result.count);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `Approved ${short(data.title)}.${note}` };
}

export async function rejectRow(id: string, reason: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can reject posts." };
  const { brand, supabase } = ctx;
  const why = reason.trim().slice(0, 1000) || "Not wanted (rejected from a list).";
  const { data, error } = await supabase.from("content_items").update({ status: "rejected", rejection_reason: why }).eq("id", id).eq("brand_id", brand.id).neq("status", "published").select("title").maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!data) return { ok: false, message: "That post was not found, or it is already published." };
  await supabase.from("publish_jobs").update({ status: "canceled", error: "The post was rejected." }).eq("brand_id", brand.id).eq("content_id", id).eq("status", "queued");
  revalidatePath("/", "layout");
  return { ok: true, message: `Rejected ${short(data.title)}. The reason is saved as feedback for future posts.` };
}

export async function rewriteRow(id: string, note: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  if (!adminConfigured()) return { ok: false, message: "The server is missing SUPABASE_SECRET_KEY, so AI production cannot run yet." };
  const { brand, supabase } = ctx;
  const { data } = await supabase.from("content_items").select("status, title, quality_summary").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) return { ok: false, message: "That post was not found." };
  if (data.status === "published") return { ok: false, message: "A published post cannot be rewritten." };
  // An approved post is locked: it goes back for approval first, and its
  // waiting channels are cancelled, so nothing old goes out meanwhile.
  if (data.status === "approved") {
    await supabase.from("content_items").update({ status: "ready_for_approval" }).eq("id", id).eq("brand_id", brand.id).eq("status", "approved");
    await supabase.from("publish_jobs").update({ status: "canceled", error: "Sent back to be rewritten." }).eq("content_id", id).eq("brand_id", brand.id).eq("status", "queued");
  }
  const own = note.trim();
  const points = String(data.quality_summary ?? "").replace(/^Score \d+\/100 after \d+ attempts?\.\s*(Open points:\s*)?/i, "").trim();
  const revision = own.length >= 3 ? own : `Rewrite it better, keeping what works:\n${points || "Stronger hook, more specific value, more natural voice."}`;
  await supabase.from("content_items").update({ revision_note: revision.slice(0, 2000), render_status: "none" }).eq("id", id).eq("brand_id", brand.id);
  await enqueue(supabase, brand.id, [id]);
  revalidatePath("/", "layout");
  return { ok: true, message: `${short(data.title)} is being rewritten${own.length >= 3 ? " with your note" : ""}. It comes back for approval, with a new video, when ready.` };
}

// The same actions for several ticked posts at once, answered in place.
const ids = (list: string[]) => [...new Set(list.filter((id) => ID.test(id)))].slice(0, 100);
const summary = (done: number, verb: string, problems: string[]) =>
  `${done} post${done === 1 ? "" : "s"} ${verb}.${problems.length ? ` ${problems.length} could not be: ${[...new Set(problems)].slice(0, 3).join("; ")}` : ""}`;

export async function scheduleMany(list: string[]): Promise<RowResult> {
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can schedule publishing." };
  let done = 0;
  const problems: string[] = [];
  for (const id of ids(list)) {
    const result = await queuePublishing(ctx.supabase, ctx.brand, id, "auto");
    if (!result.ok) problems.push(result.message);
    else {
      done++;
      if (result.runNow) publishSoon(id, result.count);
    }
  }
  revalidatePath("/", "layout");
  return { ok: done > 0, message: summary(done, "scheduled at their best free posting times", problems) };
}

export async function approveMany(list: string[]): Promise<RowResult> {
  let done = 0;
  const problems: string[] = [];
  for (const id of ids(list)) {
    const r = await approveRow(id);
    if (r.ok) done++;
    else problems.push(r.message);
  }
  return { ok: done > 0, message: summary(done, "approved", problems) };
}

export async function rejectMany(list: string[], reason: string): Promise<RowResult> {
  let done = 0;
  const problems: string[] = [];
  for (const id of ids(list)) {
    const r = await rejectRow(id, reason);
    if (r.ok) done++;
    else problems.push(r.message);
  }
  return { ok: done > 0, message: `${summary(done, "rejected", problems)}${done ? " The reason is saved as feedback for future posts." : ""}` };
}

export async function rewriteMany(list: string[]): Promise<RowResult> {
  let done = 0;
  const problems: string[] = [];
  for (const id of ids(list)) {
    const r = await rewriteRow(id, "");
    if (r.ok) done++;
    else problems.push(r.message);
  }
  return { ok: done > 0, message: `${summary(done, "sent to be rewritten with their review points", problems)}${done ? " They come back for approval when ready." : ""}` };
}

export async function deleteMany(list: string[]): Promise<RowResult> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to delete posts." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("content_items").delete().eq("brand_id", brand.id).in("id", ids(list)).neq("status", "published").select("id");
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  const n = (data ?? []).length;
  return { ok: n > 0, message: `Deleted ${n} post${n === 1 ? "" : "s"}. Published posts are always kept.` };
}

// "Write without my details" for one post or several, answered in place.
export async function writeGeneralMany(list: string[]): Promise<RowResult> {
  const { writeWithoutDetailsInPlace } = await import("@/app/content-actions");
  return writeWithoutDetailsInPlace(ids(list));
}
