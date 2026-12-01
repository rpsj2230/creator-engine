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

export type RowResult = { ok: boolean; message: string; href?: string };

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
  if (error) return { ok: false, message: (await import("@/lib/content/approval-error")).approvalProblem(error.message) };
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
  // It comes up under Posts → Rejected for review (also when rejected again).
  const { writeCloseMarks } = await import("@/lib/content/closed");
  await writeCloseMarks(supabase, brand.id, (await getUser()).id, [id], false);
  revalidatePath("/", "layout");
  return { ok: true, message: `Rejected ${short(data.title)}. The reason is saved as feedback for future posts.` };
}

// ------------------------------------------------------------ rejected posts
// Posts → Rejected: the owner reviews each rejected post and closes it (it
// leaves the calendar and lists; nothing is deleted), opens a closed one for
// review again, or brings one back to be approved.

async function rejectedOf(list: string[]) {
  const ctx = await owner();
  if (!ctx) return null;
  const chosen = ids(list);
  const { data } = chosen.length ? await ctx.supabase.from("content_items").select("id, title, proposed_date, script").eq("brand_id", ctx.brand.id).eq("status", "rejected").in("id", chosen) : { data: [] };
  return { ...ctx, posts: (data ?? []) as { id: string; title: string; proposed_date: string | null; script: string | null }[] };
}

export async function closeRejected(list: string[]): Promise<RowResult> {
  const ctx = await rejectedOf(list);
  if (!ctx) return { ok: false, message: "Only the brand owner can close rejected posts." };
  if (ctx.posts.length === 0) return { ok: false, message: "Those posts are not rejected any more (or were not found)." };
  const { writeCloseMarks } = await import("@/lib/content/closed");
  const error = await writeCloseMarks(ctx.supabase, ctx.brand.id, (await getUser()).id, ctx.posts.map((p) => p.id), true);
  if (error) return { ok: false, message: error };
  revalidatePath("/", "layout");
  const n = ctx.posts.length;
  return { ok: true, message: `${n === 1 ? `Closed ${short(ctx.posts[0].title)}` : `Closed ${n} posts`}. ${n === 1 ? "It is" : "They are"} off the calendar and lists now, kept under Rejected → Closed.` };
}

export async function reviewRejectedAgain(list: string[]): Promise<RowResult> {
  const ctx = await rejectedOf(list);
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  if (ctx.posts.length === 0) return { ok: false, message: "Those posts are not rejected any more (or were not found)." };
  const { writeCloseMarks } = await import("@/lib/content/closed");
  const error = await writeCloseMarks(ctx.supabase, ctx.brand.id, (await getUser()).id, ctx.posts.map((p) => p.id), false);
  if (error) return { ok: false, message: error };
  revalidatePath("/", "layout");
  const n = ctx.posts.length;
  return { ok: true, message: `${n === 1 ? short(ctx.posts[0].title) : `${n} posts`} back under To review, and on the calendar and lists again.` };
}

// Back to Awaiting approval (or to be written, when it has no script). A date
// already past is cleared: approved, it waits on the Reserve shelf, or the
// owner gives it a new date on its page.
export async function bringBackRejected(list: string[]): Promise<RowResult> {
  const ctx = await rejectedOf(list);
  if (!ctx) return { ok: false, message: "Only the brand owner can bring posts back." };
  if (ctx.posts.length === 0) return { ok: false, message: "Those posts are not rejected any more (or were not found)." };
  const { supabase, brand } = ctx;
  const today = new Date().toISOString().slice(0, 10);
  let back = 0;
  let undated = 0;
  let toWrite = 0;
  const problems: string[] = [];
  for (const p of ctx.posts) {
    const written = Boolean((p.script ?? "").trim());
    const past = Boolean(p.proposed_date && p.proposed_date < today);
    const { error } = await supabase
      .from("content_items")
      .update({ status: written ? "ready_for_approval" : "draft", rejection_reason: null, ...(past ? { proposed_date: null } : {}) })
      .eq("id", p.id)
      .eq("brand_id", brand.id)
      .eq("status", "rejected");
    if (error) {
      problems.push(error.message);
      continue;
    }
    back++;
    if (past) undated++;
    if (!written) {
      toWrite++;
      await enqueue(supabase, brand.id, [p.id]).catch(() => undefined);
    }
  }
  revalidatePath("/", "layout");
  if (back === 0) return { ok: false, message: problems[0] ?? "Nothing was brought back." };
  const parts = [
    `${back === 1 ? `Brought back ${short(ctx.posts[0].title)}` : `Brought back ${back} posts`}: ${toWrite === back ? "being written now" : toWrite > 0 ? `${back - toWrite} waiting for your approval, ${toWrite} being written` : "waiting for your approval (Needs me)"}.`,
    undated > 0 ? `${undated === 1 ? "Its date had" : `${undated} had dates that`} passed, so ${undated === 1 ? "it has" : "they have"} no date now: approved, ${undated === 1 ? "it waits" : "they wait"} on the Reserve shelf, or give a new date on the post's page.` : "",
    problems.length ? `${problems.length} could not be: ${problems[0]}` : "",
  ];
  return { ok: true, message: parts.filter(Boolean).join(" ") };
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
  const { chatGptRewrite } = await import("@/lib/content/batch");
  const prompt = await chatGptRewrite(supabase, brand.id, id);
  if (prompt) return { ok: true, href: prompt, message: `${short(data.title)} is written with ChatGPT, so no AI rewrites it. Opening its prompt with your note: copy it into ChatGPT and paste the reply back (also in Needs me → Rewrites to get from ChatGPT).` };
  return { ok: true, message: `${short(data.title)} is being rewritten${own.length >= 3 ? " with your note" : ""}. It comes back for approval, with a new video, when ready.` };
}

// The same actions for several ticked posts at once, answered in place.
const ids = (list: string[]) => [...new Set(list.filter((id) => ID.test(id)))].slice(0, 100);
const summary = (done: number, verb: string, problems: string[]) =>
  `${done} post${done === 1 ? "" : "s"} ${verb}.${problems.length ? ` ${problems.length} could not be: ${[...new Set(problems)].slice(0, 3).join("; ")}` : ""}`;

export async function scheduleMany(list: string[]): Promise<RowResult> {
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can schedule publishing." };
  const wanted = ids(list);
  if (wanted.length === 0) return { ok: false, message: "Tick the posts to schedule first." };
  // Sorted first, so the answer says plainly why a post was left out. A post
  // already waiting to go out keeps its time (scheduling it again would move it).
  const { data: rows, error: readError } = await ctx.supabase.from("content_items").select("id, status").eq("brand_id", ctx.brand.id).in("id", wanted);
  if (readError) return { ok: false, message: readError.message };
  const { data: waiting } = await ctx.supabase.from("publish_jobs").select("content_id").in("content_id", wanted).in("status", ["queued", "running"]);
  const busy = new Set(((waiting ?? []) as { content_id: string }[]).map((j) => j.content_id));
  const list2 = (rows ?? []) as { id: string; status: string }[];
  const notApproved = list2.filter((r) => r.status !== "approved" && r.status !== "published").length;
  const already = list2.filter((r) => (r.status === "approved" || r.status === "published") && busy.has(r.id)).length;
  let done = 0;
  const problems: string[] = [];
  for (const r of list2.filter((r) => (r.status === "approved" || r.status === "published") && !busy.has(r.id))) {
    const result = await queuePublishing(ctx.supabase, ctx.brand, r.id, "auto");
    if (!result.ok) problems.push(result.message);
    else {
      done++;
      if (result.runNow) publishSoon(r.id, result.count);
    }
  }
  if (done > 0) revalidatePath("/", "layout");
  const parts = [
    done > 0 ? `Scheduled ${done} post${done === 1 ? "" : "s"} at ${done === 1 ? "its" : "their"} best free posting time${done === 1 ? "" : "s"}.` : "Nothing was scheduled.",
    already > 0 ? `${already} ${already === 1 ? "was" : "were"} already scheduled and keep${already === 1 ? "s its time" : " their times"}.` : "",
    notApproved > 0 ? `${notApproved} ${notApproved === 1 ? "is" : "are"} not approved yet: approve the script first.` : "",
    problems.length > 0 ? `${problems.length} could not be scheduled: ${[...new Set(problems)].slice(0, 2).join("; ")}` : "",
  ];
  return { ok: done > 0, message: parts.filter(Boolean).join(" ") };
}

export async function approveMany(list: string[]): Promise<RowResult> {
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can approve posts." };
  const { brand, supabase } = ctx;
  const wanted = ids(list);
  if (wanted.length === 0) return { ok: false, message: "Tick the posts to approve first." };
  // Sorted first, so the answer says plainly why a post was left out: only a
  // post with a script waiting for approval can be approved.
  const { data: rows, error: readError } = await supabase.from("content_items").select("id, title, status, script").eq("brand_id", brand.id).in("id", wanted);
  if (readError) return { ok: false, message: readError.message };
  const list2 = (rows ?? []) as { id: string; title: string; status: string; script: string | null }[];
  const noScript = list2.filter((r) => (r.status === "draft" || r.status === "in_review") && !(r.script ?? "").trim()).length;
  const already = list2.filter((r) => r.status === "approved" || r.status === "published").length;
  const eligible = list2.filter((r) => r.status === "ready_for_approval" || r.status === "needs_revision" || ((r.status === "draft" || r.status === "in_review") && (r.script ?? "").trim()));
  const approved: string[] = [];
  const problems: string[] = [];
  for (const r of eligible) {
    const { data, error } = await supabase.from("content_items").update({ status: "approved" }).eq("id", r.id).eq("brand_id", brand.id).select("id").maybeSingle();
    if (error) problems.push((await import("@/lib/content/approval-error")).approvalProblem(error.message));
    else if (data) approved.push(r.id);
  }
  if (approved.length > 0) {
    const user = await getUser();
    await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: "content.approved", entity_type: "content_item", details: { count: approved.length, ids: approved } });
    // One start for all their videos, not one per post.
    const { startBuildOnApproval } = await import("@/lib/media/build-on-approval");
    await startBuildOnApproval(approved);
    if (await readAutoSchedule(supabase, brand.id)) {
      for (const id of approved) {
        const result = await queuePublishing(supabase, brand, id, "auto");
        if (result.ok && result.runNow) publishSoon(id, result.count);
      }
    }
    revalidatePath("/", "layout");
  }
  const parts = [
    approved.length > 0
      ? `Approved ${approved.length} post${approved.length === 1 ? "" : "s"}: ${approved.length === 1 ? "its video is" : "their videos are"} being made now (usually within 30 minutes), then ${approved.length === 1 ? "it waits" : "they wait"} under Ready to schedule.`
      : "Nothing was approved.",
    noScript > 0 ? `${noScript} ${noScript === 1 ? "has" : "have"} no script yet, so ${noScript === 1 ? "it was" : "they were"} left out: get the scripts first.` : "",
    already > 0 ? `${already} ${already === 1 ? "was" : "were"} already approved${approved.length === 0 ? ": to send them out, use Schedule selected" : ""}.` : "",
    problems.length > 0 ? `${problems.length} could not be approved: ${[...new Set(problems)].slice(0, 2).join("; ")}` : "",
  ];
  return { ok: approved.length > 0, message: parts.filter(Boolean).join(" ") };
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

// Step 2 (Ready to schedule): the owner watched the video and wants a change.
// "Change words": rewritten with the note; once it passes its reviews it is
// approved again by itself (no second script approval), its video is remade,
// and it returns to Ready to schedule. Anything waiting to publish is held.
export async function amendRow(id: string, note: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  if (!adminConfigured()) return { ok: false, message: "The server is missing SUPABASE_SECRET_KEY, so AI production cannot run yet." };
  const own = note.trim();
  if (own.length < 3) return { ok: false, message: "Write what should change in the box first (in Watch the video and read the script)." };
  const { brand, supabase } = ctx;
  const { data } = await supabase.from("content_items").select("status, title").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) return { ok: false, message: "That post was not found." };
  if (data.status !== "approved") return { ok: false, message: "Only an approved post (Ready to schedule) can be changed this way." };
  await supabase.from("publish_jobs").update({ status: "canceled", error: "Being changed at the owner's request." }).eq("content_id", id).eq("brand_id", brand.id).eq("status", "queued");
  const { AMEND_ACTION } = await import("@/lib/content/amend");
  const user = await getUser();
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: AMEND_ACTION, entity_type: "content_item", entity_id: id, details: { note: own.slice(0, 2000) } });
  await supabase.from("content_items").update({ status: "ready_for_approval", revision_note: own.slice(0, 2000), render_status: "none" }).eq("id", id).eq("brand_id", brand.id).eq("status", "approved");
  await enqueue(supabase, brand.id, [id]);
  revalidatePath("/", "layout");
  const { chatGptRewrite } = await import("@/lib/content/batch");
  const prompt = await chatGptRewrite(supabase, brand.id, id);
  if (prompt) return { ok: true, href: prompt, message: `${short(data.title)} is written with ChatGPT, so no AI changes it. Opening its prompt with your note: copy it into ChatGPT and paste the reply back; it then waits for your approval.` };
  return { ok: true, message: `${short(data.title)} is being changed with your note. You do not approve the script again: its new video is made and it comes back to Ready to schedule (usually within the hour).` };
}

// "Remake video": the same words and voice, new visuals planned with the
// owner's note (for example "more real footage, less text"). It leaves Ready
// to schedule while it is made and comes back when finished.
export async function remakeVideoRow(id: string, note: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { brand, supabase } = ctx;
  const { data } = await supabase.from("content_items").select("status, title, scene_plan, voiceover_asset_id").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) return { ok: false, message: "That post was not found." };
  if (data.status !== "approved") return { ok: false, message: "Only an approved post (Ready to schedule) can be remade this way." };
  const rows = (Array.isArray(data.scene_plan) ? data.scene_plan : []) as Record<string, unknown>[];
  if (!data.voiceover_asset_id || rows.length === 0) return { ok: false, message: "This post has no recorded voice yet, so its video is made from the start; it appears under Ready to schedule when done." };
  const own = note.trim().slice(0, 500);
  // A new plan of the scenes, following the note; the voice is kept.
  const plan = rows.map((r, i) => {
    const { visualKey: _old, ...rest } = r;
    void _old;
    return i === 0 ? { ...rest, ...(own ? { visualNote: own } : {}) } : rest;
  });
  await supabase.from("publish_jobs").update({ status: "canceled", error: "Its video is being remade at the owner's request." }).eq("content_id", id).eq("brand_id", brand.id).eq("status", "queued");
  const { error } = await supabase.from("content_items").update({ scene_plan: plan, render_status: "voiced", render_error: null }).eq("id", id).eq("brand_id", brand.id);
  if (error) return { ok: false, message: error.message };
  after(async () => {
    const { startRenderWorker } = await import("@/lib/worker-dispatch");
    await startRenderWorker({ now: true }).catch(() => null);
  });
  revalidatePath("/", "layout");
  return { ok: true, message: `${short(data.title)}: a new video is being made${own ? " with your note" : ""} (same words and voice). It comes back to Ready to schedule when finished.` };
}

// Possible repeats: the owner keeps both posts (they are not the same post).
// The pair is never shown again.
export async function keepBothRow(a: string, b: string): Promise<RowResult> {
  if (!ID.test(a) || !ID.test(b) || a === b) return { ok: false, message: "Those posts were not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { REPEAT_OK_ACTION } = await import("@/lib/content/repeats-server");
  const user = await getUser();
  const { error } = await ctx.supabase.from("audit_logs").insert({ brand_id: ctx.brand.id, actor_id: user.id, action: REPEAT_OK_ACTION, entity_type: "content_item", entity_id: a, details: { pair: [a, b] } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: "Both posts kept. This pair is not shown as a repeat again." };
}

// "Keep in reserve": the post loses its date and any scheduled publishing,
// and waits on the reserve shelf (Needs me) for an empty posting time.
export async function reserveRow(id: string): Promise<RowResult> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { brand, supabase } = ctx;
  const { data: item } = await supabase.from("content_items").select("title, status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!item) return { ok: false, message: "That post was not found." };
  if (["published", "rejected"].includes(String(item.status))) return { ok: false, message: `A ${item.status} post cannot go to the reserve shelf.` };
  const { data: cancelled } = await supabase.from("publish_jobs").update({ status: "canceled", error: "Kept in reserve by the owner." }).eq("content_id", id).eq("brand_id", brand.id).eq("status", "queued").select("id");
  const { error } = await supabase.from("content_items").update({ proposed_date: null }).eq("id", id).eq("brand_id", brand.id);
  if (error) return { ok: false, message: error.message };
  const user = await getUser();
  const { RESERVE_ACTION, reserveMessage } = await import("@/lib/content/reserve");
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: RESERVE_ACTION, entity_type: "content_item", entity_id: id, details: { canceled_jobs: (cancelled ?? []).length } });
  revalidatePath("/", "layout");
  return { ok: true, message: reserveMessage(short(item.title), String(item.status), (cancelled ?? []).length) };
}

// "Skip" on one of the owner's to-dos (Needs me, To-do page), or "Show
// again". In place; the latest choice wins.
// The picture plan of a post: the owner's own search phrases for its scenes'
// stock clips (one per line). They replace ChatGPT's; the video uses them the
// next time it is made.
export async function saveVisualPhrases(id: string, text: string): Promise<RowResult & { phrases?: string[] }> {
  if (!ID.test(id)) return { ok: false, message: "That post was not found." };
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to change posts." };
  const supabase = await createClient();
  const { data: post } = await supabase.from("content_items").select("id, status, video_asset_id, scene_plan").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!post) return { ok: false, message: "That post was not found." };
  if (post.status === "published") return { ok: false, message: "This post is already published." };
  const { phrasesFromText, VISUAL_PHRASES_ACTION } = await import("@/lib/content/batch-core");
  const phrases = phrasesFromText(text);
  const user = await getUser();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: VISUAL_PHRASES_ACTION, entity_type: "content_item", entity_id: id, details: { phrases, by: "owner" } });
  if (error) return { ok: false, message: error.message };
  // A picture plan already made from the old phrases is made again from these.
  if (Array.isArray(post.scene_plan) && post.scene_plan.length > 0) {
    const rows = (post.scene_plan as Record<string, unknown>[]).map((r) => {
      const { visual: _visual, visualKey: _key, ...rest } = r;
      return rest;
    });
    await supabase.from("content_items").update({ scene_plan: rows }).eq("id", id).eq("brand_id", brand.id);
  }
  revalidatePath("/", "layout");
  const base = phrases.length === 0 ? "Phrases cleared: each scene's clip will be found from its own words." : `Saved ${phrases.length} phrase${phrases.length === 1 ? "" : "s"}.`;
  return {
    ok: true,
    phrases,
    message: post.video_asset_id ? `${base} The current video keeps its pictures; press Remake video on the post to use them.` : `${base} The video uses them when it is made.`,
  };
}

// "Add to my to-do" (or "Remove from my to-do") on an optional item, in place.
export async function addTodoRow(id: string, add: boolean): Promise<RowResult> {
  if (!/^[a-z0-9-]{1,60}$/i.test(id)) return { ok: false, message: "That to-do was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { TODO_SKIP_ACTION } = await import("@/lib/owner-todos-core");
  const user = await getUser();
  const { error } = await ctx.supabase.from("audit_logs").insert({ brand_id: ctx.brand.id, actor_id: user.id, action: TODO_SKIP_ACTION, entity_type: "owner_todo", details: { id, skip: false, add } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: add ? "Added to your to-do. It shows in Needs me until it is done (it ticks itself off) or you skip it." : "Removed from your to-do. It stays here as optional.",
  };
}

// "Check now" on a to-do the app can test at once (owner-todos-core.ts
// CHECKABLE_TODOS): the YouTube watch-time items ask YouTube Analytics
// straight away; when it answers, the item ticks itself off.
export async function checkTodoRow(id: string): Promise<RowResult> {
  const { CHECKABLE_TODOS } = await import("@/lib/owner-todos-core");
  if (!(CHECKABLE_TODOS as readonly string[]).includes(id)) return { ok: false, message: "This one is checked by the app on its own." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  if (!adminConfigured()) return { ok: false, message: "The app's server key is not set, so it cannot check this now." };
  const { createAdminClient } = await import("@/lib/supabase/admin");
  if (id === "results-instagram") {
    const { probeInstagramInsights } = await import("@/lib/social/results");
    const ig = await probeInstagramInsights(createAdminClient(), ctx.brand.id).catch(() => ({ status: "failed" as const, detail: "the check could not run" }));
    revalidatePath("/", "layout");
    switch (ig.status) {
      case "ok":
        return { ok: true, message: "Done: the app can read your Instagram results now, and this to-do is ticked off." };
      case "permission":
        return { ok: false, message: "Instagram still refuses the results permission. Check that the insights permission is added to your Meta app's Instagram use case (step 1), then use the link on this to-do, allow everything, and press Check now again." };
      case "no-post":
        return { ok: false, message: "There is no published Instagram post yet to test with. Press Mark as done: the first results check after a post goes out confirms it (and shows this again if Instagram still refuses)." };
      case "not-connected":
        return { ok: false, message: "Instagram is not connected, so there is nothing to check. Connect it in Channels first." };
      default:
        return { ok: false, message: `The check did not finish (${ig.detail ?? "no answer"}). Try again in a minute.` };
    }
  }
  const { probeYouTubeAnalytics } = await import("@/lib/social/results");
  const probe = await probeYouTubeAnalytics(createAdminClient(), ctx.brand.id).catch(() => ({ status: "failed" as const, detail: "the check could not run" }));
  revalidatePath("/", "layout");
  switch (probe.status) {
    case "ok":
      return { ok: true, message: "Done: the app can read your YouTube watch time now, and this to-do is ticked off. Watch time is added to your videos' results at the next results check." };
    case "api-off":
      return { ok: false, message: "Google still reports the YouTube Analytics API as switched off for the project your YouTube sign-in uses. If you enabled it just now, wait 2 to 5 minutes and press Check now again. If it still fails, check that you enabled it in the same Google Cloud project as this app's OAuth client (APIs & Services → Credentials shows the client)." };
    case "reconnect":
      return { ok: false, message: "The API is on, but your YouTube sign-in does not yet allow reading analytics. Use Connect YouTube again on this to-do (it now shows the link), allow everything, then press Check now." };
    case "not-connected":
      return { ok: false, message: "YouTube is not connected, so there is nothing to check. Connect it in Channels first." };
    default:
      return { ok: false, message: `The check did not finish (${probe.detail ?? "no answer"}). Try again in a minute.` };
  }
}

// "Mark as done": the owner closes a to-do they have finished (it then
// counts as done; "Show again" on the To-do page brings it back).
export async function markTodoDoneRow(id: string): Promise<RowResult> {
  if (!/^[a-z0-9-]{1,60}$/i.test(id)) return { ok: false, message: "That to-do was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { TODO_SKIP_ACTION } = await import("@/lib/owner-todos-core");
  const user = await getUser();
  const { error } = await ctx.supabase.from("audit_logs").insert({ brand_id: ctx.brand.id, actor_id: user.id, action: TODO_SKIP_ACTION, entity_type: "owner_todo", details: { id, done: true } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: "Marked as done. It no longer shows in Needs me; the To-do page keeps it under Done, where Show again brings it back." };
}

export async function skipTodoRow(id: string, skip: boolean): Promise<RowResult> {
  if (!/^[a-z0-9-]{1,60}$/i.test(id)) return { ok: false, message: "That to-do was not found." };
  const ctx = await owner();
  if (!ctx) return { ok: false, message: "Only the brand owner can do this." };
  const { TODO_SKIP_ACTION } = await import("@/lib/owner-todos-core");
  const user = await getUser();
  const { error } = await ctx.supabase.from("audit_logs").insert({ brand_id: ctx.brand.id, actor_id: user.id, action: TODO_SKIP_ACTION, entity_type: "owner_todo", details: { id, skip } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: skip ? "Skipped. It no longer shows in Needs me; it stays on the To-do page, where Show again brings it back." : "It shows in Needs me again until it is done.",
  };
}
