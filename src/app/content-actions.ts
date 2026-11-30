"use server";

import { NO_PICTURES_NOTE } from "@/lib/media/pictures";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { dateInZone, parseSchedule, type PostingSchedule } from "@/lib/content/posting-schedule";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { planMonth, type PlannerIdea } from "@/lib/content/planner";
import { enqueue } from "@/lib/content/queue";
import { queuePublishing } from "@/lib/social/queue-publishing";
import { readAutoSchedule } from "@/lib/content/default-channels-server";
import { approvalProblem } from "@/lib/content/approval-error";
import type { Pillar } from "@/lib/types";

// The brand's posting schedule. The column arrives with migration 0027; before
// it (or when nothing is saved) the defaults for the brand's time zone apply.
async function brandSchedule(supabase: Awaited<ReturnType<typeof createClient>>, brandId: string, timezone: string): Promise<PostingSchedule> {
  const { data } = await supabase.from("brands").select("posting_schedule").eq("id", brandId).maybeSingle();
  return parseSchedule((data as { posting_schedule?: unknown } | null)?.posting_schedule ?? null, timezone);
}

function go(path: string, kind: "error" | "notice", message: string): never {
  const separator = path.includes("?") ? "&" : "?";
  redirect(`${path}${separator}${kind}=${encodeURIComponent(message)}`);
}

async function editorContext(path: string) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) go(path, "error", "You do not have permission to edit this brand.");
  return { brand, user: await getUser(), supabase: await createClient() };
}

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

// ------------------------------------------------------------------ planning
export async function planMonthAction(formData: FormData) {
  const month = String(formData.get("month"));
  const path = `/content?month=${month}`;
  if (!monthPattern.test(month)) go("/content", "error", "Choose a valid month.");
  const count = Number(formData.get("count"));
  if (!Number.isInteger(count) || count < 1 || count > 60) go(path, "error", "Enter between 1 and 60 pieces.");
  const { brand, user, supabase } = await editorContext(path);
  const [year, monthNumber] = month.split("-").map(Number);

  const [pillarsR, ideasR, existingR] = await Promise.all([
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id),
    supabase.from("ideas").select("id, title, pillar_id, status").eq("brand_id", brand.id).in("status", ["new", "shortlisted"]),
    supabase
      .from("content_items")
      .select("id", { count: "exact", head: true })
      .eq("brand_id", brand.id)
      .gte("proposed_date", `${month}-01`)
      .lte("proposed_date", `${month}-31`)
      .neq("status", "rejected"),
  ]);
  const failed = pillarsR.error ?? ideasR.error ?? existingR.error;
  if (failed) go(path, "error", failed.message);
  if ((existingR.count ?? 0) > 0) go(path, "error", "This month already has planned content. Remove it first or add pieces one at a time from ideas.");

  // Plan from tomorrow when planning the current month, so nothing lands in the past.
  const now = new Date();
  const isCurrent = now.getUTCFullYear() === year && now.getUTCMonth() + 1 === monthNumber;
  const plan = planMonth({
    pillars: (pillarsR.data ?? []) as Pillar[],
    ideas: (ideasR.data ?? []) as PlannerIdea[],
    year,
    month: monthNumber,
    count,
    firstDay: isCurrent ? now.getUTCDate() + 1 : 1,
    postingDays: (await brandSchedule(supabase, brand.id, brand.timezone)).days,
  });
  if (plan.allocation.length === 0) go(path, "error", "Approve the Brand Constitution and content pillars before planning a month.");
  if (plan.items.length === 0) go(path, "error", "No ideas are available for the approved pillars. Add or shortlist ideas in Research first.");

  const { data: planned, error } = await supabase
    .from("content_items")
    .insert(
      await (await import("@/lib/content/pillar-fill")).withPillars(
        supabase,
        plan.items.map((item) => ({
          brand_id: brand.id,
          idea_id: item.ideaId,
          pillar_id: item.pillarId,
          title: item.title,
          language: brand.primary_language,
          proposed_date: item.date,
          created_by: user.id,
        })),
      ),
    )
    .select("id");
  if (error) go(path, "error", error.message);
  await supabase.from("ideas").update({ status: "used" }).in("id", plan.items.map((i) => i.ideaId));
  // Every planned post starts being written now, in the background, exactly
  // as the posts of an accepted campaign do.
  await enqueue(supabase, brand.id, (planned ?? []).map((post) => post.id));

  revalidatePath("/", "layout");
  const gaps = plan.gaps.map((g) => `${g.pillarName} needs ${g.missing} more`).join("; ");
  go(path, "notice", `Planned ${plan.items.length} of ${count} pieces. They are being written in the background, and you will be notified as each is ready for review.${gaps ? ` Not enough ideas: ${gaps}. No filler was added.` : ""}`);
}

export async function createFromIdea(formData: FormData) {
  const { brand, user, supabase } = await editorContext("/brain/research");
  const { data: idea, error } = await supabase
    .from("ideas")
    .select("id, title, pillar_id, campaign_id")
    .eq("id", String(formData.get("idea_id")))
    .eq("brand_id", brand.id)
    .single();
  if (error || !idea) go("/brain/research", "error", error?.message ?? "Idea not found.");
  // The post stays in the idea's campaign, and is written straight away
  // (without a date: approving it books the next free posting time).
  const { data: item, error: insertError } = await supabase
    .from("content_items")
    .insert(await (await import("@/lib/content/pillar-fill")).withPillar(supabase, { brand_id: brand.id, idea_id: idea.id, pillar_id: idea.pillar_id, campaign_id: idea.campaign_id ?? null, title: idea.title, language: brand.primary_language, created_by: user.id }))
    .select("id")
    .single();
  if (insertError || !item) go("/brain/research", "error", insertError?.message ?? "Could not create content.");
  await supabase.from("ideas").update({ status: "used" }).eq("id", idea.id);
  await enqueue(supabase, brand.id, [item.id]);
  revalidatePath("/", "layout");
  go(`/content/${item.id}`, "notice", "Post created from the idea. It is being written now; you are notified when it is ready for review.");
}

// ------------------------------------------------------------------ editing
const contentInput = z.object({
  title: z.string().trim().min(3, "Give the piece a title.").max(200),
  hook: z.string().trim().max(500),
  script: z.string().trim().max(20000),
  caption: z.string().trim().max(5000),
  hashtags: z.string().trim().max(600),
  format: z.enum(["short_video", "long_video", "carousel", "image", "text"]),
  language: z.string().trim().min(2).max(30),
  proposed_date: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
});

export async function saveContent(formData: FormData) {
  const { path, message } = await saveWords(formData);
  go(path, "notice", message);
}

// "Save and approve" on a post the owner has just corrected: the words are
// saved and the post approved in one step (nothing is published yet).
export async function saveAndApproveContent(formData: FormData) {
  const saved = await saveWords(formData);
  const { id, path } = saved;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Saved. Only the brand owner can approve it.");
  const supabase = await createClient();
  const user = await getUser();
  const { error } = await supabase.from("content_items").update({ status: "approved" }).eq("id", id).eq("brand_id", brand.id).neq("status", "published");
  if (error) go(path, "error", `Saved, but not approved: ${approvalProblem(error.message)}`);
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: "content.approved", entity_type: "content_item", details: { count: 1, ids: [id], edited: true } });
  // Step 2: the video (and slides) are made now, from the approved words.
  const { startBuildOnApproval } = await import("@/lib/media/build-on-approval");
  const building = await startBuildOnApproval([id]);
  revalidatePath("/", "layout");
  go(path, "notice", `Saved and approved. Nothing is published yet.${building || saved.message.includes("rebuilt") ? " Its video is being made now; it then appears under Ready to schedule for you to watch and schedule." : " Watch the finished video and slides, then schedule it."}`);
}

// "Let AI fix these points": the post is rewritten with its own review points
// as the owner's feedback. For one post, or the ticked ones on Needs me.
export async function fixSelectedWithAI(formData: FormData) {
  const brand = await getActiveBrand();
  const back = formData.get("back") === "/needs-me" ? "/needs-me" : null;
  const ids = [...new Set(formData.getAll("ids").map(String).filter((v) => /^[0-9a-f-]{36}$/i.test(v)))];
  const path = back ?? (ids[0] ? `/content/${ids[0]}` : "/content");
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can do this.");
  if (ids.length === 0) go(path, "error", "Tick at least one post first.");
  const supabase = await createClient();
  const { data: rows } = await supabase.from("content_items").select("id, status, quality_summary").eq("brand_id", brand.id).in("id", ids);
  const posts = ((rows ?? []) as { id: string; status: string; quality_summary: string | null }[]).filter((r) => !["approved", "published"].includes(r.status));
  for (const post of posts) {
    const points = (post.quality_summary ?? "").replace(/^Score \d+\/100 after \d+ attempts?\.\s*(Open points:\s*)?/i, "").trim();
    const note = `Fix the reviewers' open points, keep everything else that works:\n${points || "Raise the overall quality: stronger hook, more specific value, more natural voice."}`;
    await supabase.from("content_items").update({ revision_note: note.slice(0, 2000), render_status: "none" }).eq("id", post.id).eq("brand_id", brand.id);
  }
  if (posts.length > 0) await enqueue(supabase, brand.id, posts.map((p) => p.id));
  revalidatePath("/", "layout");
  go(path, "notice", `${posts.length} post${posts.length === 1 ? " is" : "s are"} being rewritten to fix the review points. ${posts.length === 1 ? "It comes" : "They come"} back for approval when ready.`);
}

async function saveWords(formData: FormData): Promise<{ id: string; path: string; message: string }> {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const parsed = contentInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go(path, "error", parsed.error.issues[0].message);
  const { brand, user, supabase } = await editorContext(path);
  const input = parsed.data;
  const hashtags = [...new Set(input.hashtags.split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter(Boolean))].slice(0, 30);
  const platforms = formData.getAll("platforms").map(String);

  const { data: current, error } = await supabase.from("content_items").select("*").eq("id", id).eq("brand_id", brand.id).single();
  if (error || !current) go(path, "error", error?.message ?? "Content not found.");
  if (current.status === "published") go(path, "error", "Published content cannot be changed.");

  const wordsChanged =
    input.title !== current.title ||
    input.hook !== (current.hook ?? "") ||
    input.script !== current.script ||
    input.caption !== current.caption ||
    hashtags.join(" ") !== (current.hashtags ?? []).join(" ");

  const languageChanged = input.language !== current.language;
  const update: Record<string, unknown> = { ...input, hook: input.hook || null, hashtags, platforms };
  // A voiceover is tied to its language, so changing language retires it.
  if (languageChanged && current.voiceover_asset_id) {
    update.voiceover_asset_id = null;
    update.voice_seconds = null;
    update.scene_plan = null;
    update.render_status = "none";
  }
  if (wordsChanged && current.status !== "approved") {
    // An earlier review no longer describes the new words.
    update.quality_score = null;
    update.quality_blocked = false;
    update.quality_summary = null;
    update.rejection_reason = null;
    update.status = input.script || input.caption ? "ready_for_approval" : "draft";
  }
  const { error: updateError } = await supabase.from("content_items").update(update).eq("id", id);
  if (updateError) go(path, "error", updateError.message);
  // A date the owner sets is kept: crowded days are evened out around it.
  if (input.proposed_date && input.proposed_date !== current.proposed_date) {
    const { OWNER_DATE_ACTION } = await import("@/lib/campaigns/calendar-core");
    await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: OWNER_DATE_ACTION, entity_type: "content_item", entity_id: id, details: { date: input.proposed_date } });
  }
  // Video and slide images are made once the script is approved. Before
  // that, an edit only retires those made for the earlier words (approving
  // makes new ones); after it, they are made again at once.
  const approvedNow = current.status === "approved";
  // New words (or a new format) mean the slide images no longer match.
  if (wordsChanged || input.format !== current.format) {
    if (approvedNow) {
      const { queueSlides } = await import("@/lib/media/slides-queue");
      await queueSlides(supabase, id, input.script ? input.format : null);
    } else {
      await supabase.from("content_items").update({ slides_status: "none", slide_asset_ids: [] }).eq("id", id);
    }
  }
  // The finished video follows the words: new spoken words are recorded
  // again and the video rebuilt; a new title or hook rebuilds the video and
  // its cover with the same voice. The current video stays until the new one
  // is ready, and nothing is published from the old one meanwhile. (A video
  // cut from the owner's own footage is left as it is.)
  const spokenChanged = input.script !== current.script && (input.script ?? "").trim().length >= 20;
  // The owner's own words for the video's cover (an empty box hands the
  // cover back to the line written for the title).
  let coverChanged = false;
  if (formData.has("cover_line")) {
    const typed = String(formData.get("cover_line") ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    const { readCoverRecord } = await import("@/lib/media/cover-line-server");
    const { COVER_LINE_ACTION } = await import("@/lib/media/cover-line");
    const record = await readCoverRecord(supabase, brand.id, id).catch(() => null);
    if (typed !== (record?.by === "owner" ? record.line : "")) {
      coverChanged = true;
      await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: COVER_LINE_ACTION, entity_type: "content_item", entity_id: id, details: { line: typed, key: null, by: typed ? "owner" : "ai" } });
    }
  }
  const lookChanged = input.title !== current.title || input.hook !== (current.hook ?? "") || coverChanged;
  let remade = "";
  if (!approvedNow && !languageChanged && (spokenChanged || (lookChanged && current.video_asset_id))) {
    // Not approved yet: the old voice (for new words) and video no longer
    // match, so they are set aside; approving makes new ones.
    await supabase
      .from("content_items")
      .update(spokenChanged ? { render_status: "none", render_error: null, voiceover_asset_id: null, voice_seconds: null, scene_plan: null, video_asset_id: null } : { render_status: "none", render_error: null, video_asset_id: null })
      .eq("id", id);
    remade = " Its video is made once you approve it.";
  } else if (!languageChanged && (spokenChanged || (lookChanged && current.voiceover_asset_id))) {
    const { data: footage } = await supabase.from("content_assets").select("asset_id").eq("content_id", id).eq("role", "footage").limit(1);
    if ((footage ?? []).length === 0 && adminConfigured()) {
      if (spokenChanged) {
        await supabase.from("content_items").update({ render_status: "voicing", render_error: null }).eq("id", id);
        after(async () => {
          try {
            const { generateVoiceover } = await import("@/lib/media/voiceover");
            await generateVoiceover(id, user.id);
          } catch (error) {
            console.error(`re-voice ${id}: ${error instanceof Error ? error.message : "failed"}`);
          }
        });
        remade = " Your new words are being recorded and the video rebuilt; the current video stays until the new one is ready (usually within 30 minutes).";
      } else {
        await supabase.from("content_items").update({ render_status: "voiced", render_error: null }).eq("id", id);
        after(async () => {
          const { startRenderWorker } = await import("@/lib/worker-dispatch");
          await startRenderWorker({ now: true }).catch(() => null);
        });
        remade = ` The video and its cover are being rebuilt with the new ${coverChanged && input.title === current.title && input.hook === (current.hook ?? "") ? "cover words" : "title"}; the current video stays until the new one is ready.`;
      }
    }
  }
  // Words typed by a person on a post no agent or library has written are
  // marked as the owner's. Best effort: the column arrives with migration 0022.
  if (wordsChanged && !current.written_by && (input.script || input.caption)) {
    await supabase.from("content_items").update({ written_by: "owner" }).eq("id", id).is("written_by", null);
  }

  if (wordsChanged) {
    const { data: last } = await supabase.from("content_versions").select("version").eq("content_id", id).order("version", { ascending: false }).limit(1);
    await supabase.from("content_versions").insert({
      content_id: id,
      brand_id: brand.id,
      version: (last?.[0]?.version ?? 0) + 1,
      title: input.title,
      hook: input.hook || null,
      script: input.script,
      caption: input.caption,
      author: "owner",
      note: current.status === "approved" ? "Edited after approval; approval withdrawn" : "Edited",
      created_by: user.id,
    });
  }
  revalidatePath("/", "layout");
  return {
    id,
    path,
    message:
      (wordsChanged && current.status === "approved"
        ? "Saved. The approved version was changed, so this piece needs your approval again."
        : languageChanged
          ? `Saved in ${input.language}. The old voiceover was cleared — rewrite the script in ${input.language} if needed, then regenerate the voiceover.`
          : "Saved.") + remade,
  };
}

export async function deleteContent(formData: FormData) {
  const { brand, supabase } = await editorContext("/content");
  const { error } = await supabase.from("content_items").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) go("/content", "error", error.message);
  revalidatePath("/", "layout");
  go("/content", "notice", "Content removed.");
}

// ------------------------------------------------------------------ approval
export async function approveContent(formData: FormData) {
  const back = String(formData.get("back") || "/content");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(back, "error", "Only the brand owner can approve content.");
  const ids = formData.getAll("ids").map(String).filter(Boolean);
  if (ids.length === 0) go(back, "error", "Select at least one piece to approve.");
  const supabase = await createClient();
  const user = await getUser();

  let approved = 0;
  const problems: string[] = [];
  const approvedPosts: { id: string; title: string }[] = [];
  for (const id of ids) {
    const { data, error } = await supabase.from("content_items").update({ status: "approved" }).eq("id", id).eq("brand_id", brand.id).select("title").maybeSingle();
    if (error) problems.push(approvalProblem(error.message));
    else if (data) {
      approved += 1;
      approvedPosts.push({ id, title: String(data.title ?? "") });
    }
  }
  if (approved > 0) {
    await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: "content.approved", entity_type: "content_item", details: { count: approved, ids } });
  }
  // Step 2: each approved post's video (and slides) are made now.
  const { startBuildOnApproval } = await import("@/lib/media/build-on-approval");
  const building = await startBuildOnApproval(approvedPosts.map((p) => p.id));

  // Approval also schedules each post (unless switched off in Settings): the
  // best free time on its date, or the next free posting time.
  const scheduled: string[] = [];
  const notScheduled: string[] = [];
  if (approvedPosts.length > 0 && (await readAutoSchedule(supabase, brand.id))) {
    for (const post of approvedPosts) {
      const result = await queuePublishing(supabase, brand, post.id, "auto");
      if (!result.ok) notScheduled.push(`“${post.title.slice(0, 60)}”: ${result.message}`);
      else {
        scheduled.push(approvedPosts.length === 1 ? result.message : `“${post.title.slice(0, 60)}”: ${result.message.split(".")[0]}`);
        if (result.runNow) await publishSoon(post.id, result.count);
      }
    }
  }
  revalidatePath("/", "layout");
  const scheduleNote = [
    scheduled.length > 0 ? (approvedPosts.length === 1 ? ` ${scheduled[0]}` : ` Scheduled: ${scheduled.join("; ")}.`) : "",
    notScheduled.length > 0 ? ` Not scheduled yet (press Schedule to publish on the post once it is ready): ${notScheduled.join("; ")}` : "",
  ].join("");
  if (problems.length > 0) go(back, "error", `${approved} approved. ${problems.length} could not be approved: ${[...new Set(problems)].join("; ")}.${scheduleNote}`);
  const waitNote =
    scheduled.length === 0 && notScheduled.length === 0 && approved > 0
      ? building > 0
        ? ` Nothing is published yet: ${building === 1 ? "its video is" : `the videos of ${building} posts are`} being made now (usually within 30 minutes), then appear under Needs me → Ready to schedule for you to watch and schedule.`
        : " Nothing is published yet: watch the finished video and slides, then schedule it (on the post, or Needs me → Ready to schedule)."
      : "";
  go(back, "notice", `${approved} piece${approved === 1 ? "" : "s"} approved and locked.${scheduleNote}${waitNote}`);
}

export async function rejectContent(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 3) go(path, "error", "Say briefly why, so future content can learn from it.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can reject content.");
  const supabase = await createClient();
  const { error } = await supabase.from("content_items").update({ status: "rejected", rejection_reason: reason }).eq("id", id).eq("brand_id", brand.id);
  if (error) go(path, "error", error.message);
  // It comes up under Posts → Rejected for review (also when rejected again).
  const { writeCloseMarks } = await import("@/lib/content/closed");
  await writeCloseMarks(supabase, brand.id, (await getUser()).id, [id], false);
  revalidatePath("/", "layout");
  go(path, "notice", "Rejected. The reason is saved as feedback. Review and close it under Posts → Rejected.");
}

export async function reopenContent(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can withdraw an approval.");
  const supabase = await createClient();
  const { error } = await supabase.from("content_items").update({ status: "ready_for_approval", rejection_reason: null }).eq("id", id).eq("brand_id", brand.id);
  if (error) go(path, "error", error.message);
  // A post no longer approved must not go out: its waiting channels are cancelled.
  const { data: stopped } = await supabase.from("publish_jobs").update({ status: "canceled", error: "Approval withdrawn." }).eq("content_id", id).eq("brand_id", brand.id).eq("status", "queued").select("id");
  revalidatePath("/", "layout");
  go(path, "notice", `Sent back for approval.${(stopped ?? []).length > 0 ? " Its scheduled publishing is cancelled; approving it again schedules it again." : ""}`);
}

// ------------------------------------------------------------------ AI production
export async function generateContent(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  if (!adminConfigured()) go(path, "error", "The server is missing SUPABASE_SECRET_KEY, so AI production cannot run yet.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can start AI production.");
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("id, status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) go(path, "error", "Content not found.");
  if (data.status === "approved" || data.status === "published") {
    go(path, "error", "Approved or published content is not rewritten. Withdraw the approval first.");
  }
  await enqueue(supabase, brand.id, [id]);
  revalidatePath("/", "layout");
  go(path, "notice", "Queued. It will be written and reviewed in the background, and you will be notified when it is ready.");
}

// Generates or regenerates the voiceover for a post, from its current script.
export async function generateVoiceoverAction(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can generate the voiceover.");
  const user = await getUser();
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("id").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) go(path, "error", "Content not found.");
  const { generateVoiceover } = await import("@/lib/media/voiceover");
  const result = await generateVoiceover(id, user.id);
  revalidatePath(path);
  if (result.ok && result.queued) go(path, "notice", "The voiceover is being recorded by the worker with the built-in voice. It arrives within a few minutes, and the video follows by itself. You can leave this page.");
  go(path, result.ok ? "notice" : "error", result.ok ? `Voiceover ready (about ${Math.round(result.seconds)} seconds).` : result.error);
}

// Fills an unwritten post from the evergreen library (or a reading list), with
// no AI involved. The owner asked for it, so the "slot is near" check is skipped.
export async function fillFromLibraryAction(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can do this.");
  if (!adminConfigured()) go(path, "error", "The server is missing SUPABASE_SECRET_KEY, so this cannot run yet.");
  const user = await getUser();
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("id").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) go(path, "error", "Content not found.");
  const { tryStandIn } = await import("@/lib/content/standin");
  const result = await tryStandIn(id, user.id, { force: true });
  revalidatePath(path);
  go(path, result.used ? "notice" : "error", result.used ? `Prepared “${result.title}” from the evergreen library. Review it, then approve.` : (result.reason ?? "No stand-in is available."));
}

// Schedules the post to auto-publish to its connected platforms at its date.
// "Publish now" (when=now) queues the post for this moment and starts the
// publisher at once, in the background; the post's page shows each channel's
// progress and updates itself.
// How a post is put in the publishing queue:
//   "now"  – at once ("Publish now");
//   "slot" – the best free time on its date, or at once when it has no date
//            or the date has passed (the Schedule button);
//   "auto" – on approval: the best free time on its date, or, when it has no
//            date or the date has passed, the next free time in the posting
//            schedule (and the post takes that date).
// Scheduling lives in lib/social/queue-publishing (shared with the gap filler).

// Runs the publisher for one post right away, after the page has answered,
// rather than waiting for its next round.
async function publishSoon(id: string, count: number) {
  const { processPublishQueue } = await import("@/lib/social/publish");
  after(async () => {
    try {
      await processPublishQueue(Math.max(1, count), { contentId: id });
    } catch (error) {
      console.error(`publish now ${id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  });
}

// "Publish now" or "Schedule to publish" on a post's page.
export async function schedulePublish(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can schedule publishing.");
  const supabase = await createClient();
  // "Schedule" never means "now" (that is the Publish now button): a post whose
  // date has passed, or has none, takes the next free posting time.
  // From the post itself: it keeps the date set on it (an extra time that day
  // if its usual times are taken), rather than moving to another day.
  const result = await queuePublishing(supabase, brand, id, formData.get("when") === "now" ? "now" : "date");
  if (!result.ok) go(path, "error", result.message);
  revalidatePath(path);
  if (result.runNow) await publishSoon(id, result.count);
  go(path, "notice", result.message);
}

// Schedules the ticked approved posts (Needs me → Ready to schedule), each at
// the best free time on its date or the next free posting time.
export async function scheduleSelected(formData: FormData) {
  const path = "/needs-me";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can schedule publishing.");
  const ids = [...new Set(formData.getAll("ids").map(String).filter((v) => /^[0-9a-f-]{36}$/i.test(v)))];
  if (ids.length === 0) go(path, "error", "Tick at least one post first.");
  const supabase = await createClient();
  const done: string[] = [];
  const problems: string[] = [];
  for (const id of ids) {
    const result = await queuePublishing(supabase, brand, id, "auto");
    if (!result.ok) problems.push(result.message);
    else {
      done.push(result.message.split(".")[0]);
      if (result.runNow) await publishSoon(id, result.count);
    }
  }
  revalidatePath("/", "layout");
  if (done.length === 0) go(path, "error", problems[0] ?? "Nothing was scheduled.");
  go(path, "notice", `Scheduled ${done.length} post${done.length === 1 ? "" : "s"}.${problems.length ? ` ${problems.length} could not be: ${[...new Set(problems)].join("; ")}` : ""}`);
}

// Cancels any queued or failed publish jobs for the post.
export async function cancelPublish(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can cancel publishing.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("publish_jobs")
    .update({ status: "canceled" })
    .eq("content_id", id)
    .eq("brand_id", brand.id)
    .in("status", ["queued", "failed"]);
  if (error) go(path, "error", error.message);
  revalidatePath(path);
  go(path, "notice", "Publishing canceled.");
}

// Marks an approved post as published (the owner posted it manually from the
// download kit). The database trigger allows published only from approved.
export async function markPublished(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can mark a post published.");
  const supabase = await createClient();
  const { data: item } = await supabase.from("content_items").select("status, proposed_date").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!item) go(path, "error", "Content not found.");
  if (item.status !== "approved") go(path, "error", "Approve the post before marking it published.");
  // A post without a date takes today's, so it shows on the calendar.
  const today = item.proposed_date ? {} : { proposed_date: dateInZone(new Date(), (await brandSchedule(supabase, brand.id, brand.timezone)).timezone) };
  const { error } = await supabase.from("content_items").update({ status: "published", ...today }).eq("id", id).eq("brand_id", brand.id);
  if (error) go(path, "error", error.message);
  revalidatePath(path);
  revalidatePath("/schedule");
  go(path, "notice", "Marked as published.");
}

// Queues the post for video assembly by the render worker. The post must have a
// voiceover; setting render_status back to "voiced" makes the worker pick it up.
// The owner does not want to wait for the free picture allowance to renew:
// build the video now, with the brand's plain background behind the captions.
export async function buildWithoutPictures(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can create the video.");
  const supabase = await createClient();
  const { data: item } = await supabase.from("content_items").select("id, voiceover_asset_id, status, render_status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!item) go(path, "error", "Content not found.");
  if (item.status === "published") go(path, "error", "Published content is not re-rendered.");
  if (!item.voiceover_asset_id) go(path, "error", "Generate the voiceover first, then create the video.");
  if (item.render_status === "rendering") go(path, "error", "A video is already being rendered for this post.");
  const { error } = await supabase.from("content_items").update({ render_status: "voiced", render_error: NO_PICTURES_NOTE }).eq("id", id).eq("brand_id", brand.id);
  if (error) go(path, "error", error.message);
  const { startRenderWorker } = await import("@/lib/worker-dispatch");
  await startRenderWorker({ now: true });
  revalidatePath(path);
  go(path, "notice", "The video is being built now with plain backgrounds. It appears here in a few minutes.");
}

export async function renderVideoAction(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can create the video.");
  const supabase = await createClient();
  const { data: item } = await supabase
    .from("content_items")
    .select("id, voiceover_asset_id, status, render_status")
    .eq("id", id)
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (!item) go(path, "error", "Content not found.");
  if (item.status === "published") go(path, "error", "Published content is not re-rendered.");
  if (item.render_status === "rendering") go(path, "error", "A video is already being rendered for this post.");
  // A post made from the owner's footage has no voiceover of its own: its
  // video is made by editing the footage again.
  if (!item.voiceover_asset_id && adminConfigured()) {
    const admin = createAdminClient();
    const { footageSource, queueFootage } = await import("@/lib/media/footage-queue");
    if (await footageSource(admin, id)) {
      await queueFootage(admin, id);
      revalidatePath(path);
      go(path, "notice", "The worker is editing the footage again. The new video appears here in a few minutes and you are notified when it is ready.");
    }
  }
  if (!item.voiceover_asset_id) go(path, "error", "Generate the voiceover first, then create the video.");
  const { error } = await supabase
    .from("content_items")
    .update({ render_status: "voiced", render_error: null })
    .eq("id", id)
    .eq("brand_id", brand.id);
  if (error) go(path, "error", error.message);
  revalidatePath(path);
  const { startRenderWorker } = await import("@/lib/worker-dispatch");
  const start = await startRenderWorker({ now: true });
  go(path, "notice", start.started ? "Assembling the video now. It appears here in a few minutes and you are notified when it is ready." : "Queued for video assembly. You will be notified when the video is ready.");
}

// "Recreate with feedback": stores the owner's note and re-queues writing.
export async function recreateWithFeedback(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const note = String(formData.get("note") ?? "").trim();
  if (note.length < 3) go(path, "error", "Say what you would like changed.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can do this.");
  if (!adminConfigured()) go(path, "error", "The server is missing SUPABASE_SECRET_KEY, so AI production cannot run yet.");
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) go(path, "error", "Content not found.");
  if (data.status === "published") go(path, "error", "Published content cannot be recreated.");
  if (data.status === "approved") await sendBackForRewrite(supabase, brand.id, id);
  await supabase.from("content_items").update({ revision_note: note.slice(0, 2000), render_status: "none" }).eq("id", id);
  const { enqueue } = await import("@/lib/content/queue");
  await enqueue(supabase, brand.id, [id]);
  revalidatePath("/", "layout");
  go(path, "notice", "Thanks. It is being rewritten with your feedback, and re-voiced when ready. You will be notified.");
}

// "Rewrite with ChatGPT (no AI)": the owner's comment is kept with the post,
// and the ChatGPT page opens with one prompt holding the current script and
// the comment. The reply pasted back replaces the words (checked by the rules)
// and the post waits for approval again. The app's AI does not touch it.
export async function rewriteWithChatGpt(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const note = String(formData.get("note") ?? "").trim();
  if (note.length < 3) go(path, "error", "Write what you would like changed first.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can do this.");
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) go(path, "error", "Content not found.");
  if (data.status === "published") go(path, "error", "Published content cannot be rewritten.");
  if (data.status === "in_review") go(path, "error", "The AI is reviewing it right now; try again in a few minutes.");
  // An approved post goes back to approval (its scheduled channel posts are cancelled; approving again schedules it again).
  if (data.status === "approved") await sendBackForRewrite(supabase, brand.id, id);
  await supabase.from("content_items").update({ revision_note: note.slice(0, 2000), render_status: "none" }).eq("id", id).eq("brand_id", brand.id);
  // Kept for ChatGPT, so the app's writer does not write it meanwhile.
  const user = await getUser();
  const { claimPosts } = await import("@/lib/content/batch");
  await claimPosts(supabase, brand.id, user.id, [id]);
  revalidatePath("/", "layout");
  redirect(data.status === "rejected" ? `/content/batch?fix=${id}` : `/content/batch?post=${id}&again=1`);
}

// Sets the background music for one post. An empty choice means "follow the
// Brand Kit". The video has to be re-rendered for the change to be heard.
export async function setPostMusic(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can change the music.");
  const choice = String(formData.get("music_preset") ?? "");
  const { isMusicPreset } = await import("@/lib/media/music");
  if (choice !== "" && !isMusicPreset(choice)) go(path, "error", "Unknown music track.");
  const supabase = await createClient();
  const { error } = await supabase.from("content_items").update({ music_preset: choice === "" ? null : choice }).eq("id", id).eq("brand_id", brand.id);
  if (error) go(path, "error", error.code === "PGRST204" || /music_preset/.test(error.message) ? "To choose music per post, run migration 0024_playbook_and_post_music.sql in Supabase first." : error.message);
  revalidatePath(path);
  go(path, "notice", "Music saved for this post. Re-render the video to hear it.");
}

// Asks the worker to draw (or redraw) the slide images of a carousel or image post.
export async function renderSlidesAction(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can create the slide images.");
  const supabase = await createClient();
  const { data: item } = await supabase.from("content_items").select("id, format, script, status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!item) go(path, "error", "Content not found.");
  const { hasSlides } = await import("@/lib/media/slides-queue");
  if (!hasSlides(item.format)) go(path, "error", "Only carousel and image posts have slide images.");
  if (!item.script || !String(item.script).trim()) go(path, "error", "Write the post first, then create its slide images.");
  if (item.status === "published") go(path, "error", "Published content is not redrawn.");
  const { error } = await supabase.from("content_items").update({ slides_status: "pending", slides_error: null }).eq("id", id).eq("brand_id", brand.id);
  if (error) go(path, "error", error.code === "PGRST204" || /slides_/.test(error.message) ? "To create slide images, run migration 0025_slide_images.sql in Supabase first." : error.message);
  revalidatePath(path);
  const { startRenderWorker } = await import("@/lib/worker-dispatch");
  const start = await startRenderWorker({ now: true });
  go(path, "notice", start.started ? "Drawing the slide images now. They appear here in a few minutes and you are notified when they are ready." : "Slide images queued. They are drawn on the video worker's next run and you are notified when they are ready.");
}

// Several posts at once, ticked in a list: reject them (the brand owner; the
// reason is kept as feedback for future posts) or delete them. Published
// posts are never changed here. A post taken out of the plan also stops any
// publishing that was waiting for it.
export async function bulkPostsAction(formData: FormData) {
  return bulkPosts(String(formData.get("op") ?? ""), formData);
}

// One action per button. A button that sends its form to its own action
// loses its name and value (React uses the name to mark which action to
// run), so the choice cannot travel as op=reject on the button itself.
export async function rejectSelectedPosts(formData: FormData) {
  return bulkPosts("reject", formData);
}
export async function deleteSelectedPosts(formData: FormData) {
  return bulkPosts("delete", formData);
}

async function bulkPosts(op: string, formData: FormData) {
  const rawBack = String(formData.get("back") ?? "/content");
  const back = rawBack.startsWith("/") && !rawBack.startsWith("//") ? rawBack : "/content";
  const ids = [...new Set(formData.getAll("ids").map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (ids.length === 0) go(back, "error", "Tick at least one post first.");
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const { data: rows } = await supabase.from("content_items").select("id, status").eq("brand_id", brand.id).in("id", ids);
  const found = (rows ?? []) as { id: string; status: string }[];
  const published = found.filter((r) => r.status === "published").length;
  const target = found.filter((r) => r.status !== "published").map((r) => r.id);
  const kept = published > 0 ? ` ${published} published post${published === 1 ? " was" : "s were"} kept: published posts cannot be removed here.` : "";
  if (target.length === 0) go(back, "error", `Nothing to change.${kept}`);

  if (op === "reject") {
    if (brand.role !== "owner") go(back, "error", "Only the brand owner can reject posts.");
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000) || "Not wanted (rejected with others from a list).";
    const { data: done, error } = await supabase.from("content_items").update({ status: "rejected", rejection_reason: reason }).eq("brand_id", brand.id).in("id", target).select("id");
    if (error) go(back, "error", error.message);
    await supabase.from("publish_jobs").update({ status: "canceled", error: "The post was rejected." }).eq("brand_id", brand.id).in("content_id", target).eq("status", "queued");
    const { writeCloseMarks } = await import("@/lib/content/closed");
    await writeCloseMarks(supabase, brand.id, (await getUser()).id, ((done ?? []) as { id: string }[]).map((r) => r.id), false);
    revalidatePath("/", "layout");
    go(back, "notice", `Rejected ${(done ?? []).length} post${(done ?? []).length === 1 ? "" : "s"}. The reason is saved as feedback for future posts.${kept}`);
  }
  if (op === "delete") {
    if (!canEdit(brand.role)) go(back, "error", "You do not have permission to delete posts.");
    const { data: done, error } = await supabase.from("content_items").delete().eq("brand_id", brand.id).in("id", target).select("id");
    if (error) go(back, "error", error.message);
    revalidatePath("/", "layout");
    go(back, "notice", `Deleted ${(done ?? []).length} post${(done ?? []).length === 1 ? "" : "s"}.${kept}`);
  }
  go(back, "error", "Choose Reject or Delete.");
}

// The owner's answers to a post's questions about their own experience. Each
// answer is saved to Personal knowledge (verified: the owner said it), so
// every later post can use it too, and the post is rewritten with them.
// Saves the owner's answers for one post: each becomes verified Personal
// knowledge (marked when its wording began as a suggestion), the questions
// are closed and the post gets a revision note. Returns how many answers were
// saved, or why nothing was. The caller queues the rewrite.
async function saveOwnerAnswers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  brandId: string,
  userId: string,
  id: string,
  form: FormData,
  legacyNames: boolean,
): Promise<{ saved: number; error?: string }> {
  const { data: post } = await supabase.from("content_items").select("id, status, pillar_id").eq("id", id).eq("brand_id", brandId).maybeSingle();
  if (!post) return { saved: 0, error: "Content not found." };
  if (post.status === "published") return { saved: 0, error: "This post is already published." };
  const { readOwnerQuestions, saveOwnerQuestions } = await import("@/lib/content/owner-questions");
  const { answersFromForm, answersNote, isTimeSensitive, knowledgeTitle, OWNER_ANSWER_TAG, SUGGESTED_ANSWER_TAG, TIME_SENSITIVE_TAG } = await import("@/lib/content/owner-questions-core");
  const asked = await readOwnerQuestions(supabase, brandId, id);
  if (!asked || asked.answered) return { saved: 0, error: "There are no open questions for this post." };
  const { pairs, unanswered } = answersFromForm(form, id, asked, legacyNames);
  if (pairs.length === 0) return { saved: 0, error: "Answer at least one question (a sentence or two is enough)." };

  // Saved as your own, verified experience, for this post and every later one.
  // Each fact is kept once: the same question answered again updates the
  // fact already there (the newest answer wins) instead of adding a copy.
  const rows = pairs.map((p) => ({
    brand_id: brandId,
    kind: "experience",
    title: knowledgeTitle(p.question),
    body: p.answer,
    // A price, rule or "now" fact is marked, so later posts give it with its
    // date and stop using it once it is a year old.
    tags: [OWNER_ANSWER_TAG, ...(p.suggested ? [SUGGESTED_ANSWER_TAG] : []), ...(isTimeSensitive(p.question, p.answer) ? [TIME_SENSITIVE_TAG] : [])],
    pillar_id: post.pillar_id ?? null,
    provenance: "owner_confirmed",
    verified: true,
    created_by: userId,
  }));
  // An answer to a question already answered (same title, or clearly the same
  // question in other words) updates that fact instead of adding a near-copy.
  const { data: existing } = await supabase.from("personal_knowledge").select("id, title, body, tags").eq("brand_id", brandId).eq("verified", true).limit(3000);
  const known = (existing ?? []) as { id: string; title: string; body: string; tags: string[] | null }[];
  const { afterWordsChanged } = await import("@/lib/knowledge/topics");
  const { clearFingerprint } = await import("@/lib/knowledge/facts");
  const sameTitle = new Map(known.map((k) => [k.title.trim().toLowerCase(), k]));
  const { matchSavedAnswer } = await import("@/lib/content/owner-questions-core");
  const fresh: typeof rows = [];
  for (const row of rows) {
    const found = sameTitle.get(row.title.trim().toLowerCase()) ?? matchSavedAnswer(row.title, known);
    if (!found) fresh.push(row);
    else if (found.body.trim() !== row.body.trim()) {
      const { error } = await supabase.from("personal_knowledge").update({ body: row.body, tags: afterWordsChanged(found.tags, row.tags), verified: true }).eq("id", found.id);
      if (error) return { saved: 0, error: error.message };
      await clearFingerprint(supabase, [found.id]);
    }
  }
  if (fresh.length > 0) {
    const { error: saveError } = await supabase.from("personal_knowledge").insert(fresh);
    if (saveError) return { saved: 0, error: saveError.message };
  }
  await saveOwnerQuestions(supabase, { id, brand_id: brandId }, { ...asked, answered: true }, { type: "user", id: userId });
  // Rewritten with the answers, and with what Personal knowledge already
  // answered for this post (and re-voiced when it passes review).
  await supabase.from("content_items").update({ revision_note: answersNote([...(asked.known ?? []), ...pairs], unanswered), render_status: "none" }).eq("id", id).eq("brand_id", brandId);
  return { saved: pairs.length };
}

export async function answerOwnerQuestions(formData: FormData) {
  const id = String(formData.get("id"));
  // From the Needs me page the owner goes back there; otherwise to the post.
  const back = formData.get("back") === "/needs-me" ? "/needs-me" : null;
  const path = back ?? `/content/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can answer for their own experience.");
  const user = await getUser();
  const supabase = await createClient();
  // The post page names its fields answer_<n>; the Needs me page a_<post>_<n>.
  const result = await saveOwnerAnswers(supabase, brand.id, user.id, id, formData, !formData.has(`a_${id}_0`));
  if (result.error) go(path, "error", result.error);
  await enqueue(supabase, brand.id, [id]);
  revalidatePath("/", "layout");
  go(path, "notice", `Thanks. ${result.saved} answer${result.saved === 1 ? " is" : "s are"} saved to your Personal knowledge for future posts too, and this post is being rewritten with ${result.saved === 1 ? "it" : "them"}. You are notified when it is ready.`);
}

// Confirms the answers for several posts at once (the ticked ones on the
// Needs me page, or the one whose own button was pressed), then queues them
// all to be rewritten.
export async function answerManyOwnerQuestions(formData: FormData) {
  return confirmAnswers(formData.getAll("ids").map(String), formData, "Tick at least one post first, or use the post's own Confirm button.");
}

// One post's own "Confirm" button: the post is bound to the action, so no tick
// is needed.
export async function answerOnePostQuestions(postId: string, formData: FormData) {
  return confirmAnswers([postId], formData, "This post could not be found.");
}


// After answers are saved, the other waiting posts are checked against the
// grown Personal knowledge straight away, so a fact given once fills every
// post that asks for it (in the background, after the page has answered).
function recheckOtherPosts() {
  after(async () => {
    try {
      const { fillMissingSuggestions } = await import("@/lib/content/owner-questions");
      await fillMissingSuggestions(createAdminClient(), { limit: 40, deadline: Date.now() + 240_000, atOnce: 4 });
    } catch (error) {
      console.error(`recheck after answers: ${error instanceof Error ? error.message : "failed"}`);
    }
  });
}

// "Answer once": one answer per common question, saved once to Personal
// knowledge and filled into every post that asked it. Posts left with no
// questions are rewritten with what they now know. Answered in place: Needs
// me does not reload.
export async function answerCommonQuestionsInPlace(formData: FormData): Promise<{ ok: boolean; message: string }> {
  return answerCommonCore(formData);
}

async function answerCommonCore(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can answer for their own experience." };
  const user = await getUser();
  const supabase = await createClient();
  const { openQuestions, applyAnswerToPosts } = await import("@/lib/content/owner-questions");
  const { factTitle, isTimeSensitive, OWNER_ANSWER_TAG, SUGGESTED_ANSWER_TAG, TIME_SENSITIVE_TAG } = await import("@/lib/content/owner-questions-core");
  const open = await openQuestions(supabase, brand.id);
  // The form carries each group exactly as it was shown (its question and the
  // posts' questions it covers), so regrouping in the background meanwhile
  // cannot lose the answers. Questions no longer waiting are simply skipped.
  const count = Math.min(30, Number(formData.get("groups")) || 0);
  const groups: { question: string; suggestion: string; items: { postId: string; question: string }[]; posts: string[] }[] = [];
  for (let i = 0; i < count; i += 1) {
    let items: { postId: string; question: string }[] = [];
    try {
      const raw = JSON.parse(String(formData.get(`ci_${i}`) ?? "[]")) as unknown;
      items = (Array.isArray(raw) ? raw : []).filter((it): it is { postId: string; question: string } => typeof it?.postId === "string" && typeof it?.question === "string" && /^[0-9a-f-]{36}$/i.test(it.postId));
    } catch {
      items = [];
    }
    let posts: string[] = [];
    try {
      const raw = JSON.parse(String(formData.get(`cp_${i}`) ?? "[]")) as unknown;
      posts = (Array.isArray(raw) ? raw : []).filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 200));
    } catch {
      posts = [];
    }
    groups.push({ question: String(formData.get(`cq_${i}`) ?? "").slice(0, 240), suggestion: String(formData.get(`cs_${i}`) ?? ""), items, posts });
  }
  const finished = new Set<string>();
  let answered = 0;
  for (const [i, group] of groups.entries()) {
    const answer = String(formData.get(`c_${i}`) ?? "").trim().slice(0, 2000);
    if (!answer || !group.question || group.items.length === 0) continue;
    const title = factTitle(group.question, group.posts);
    const tags = [OWNER_ANSWER_TAG, ...(answer === group.suggestion ? [SUGGESTED_ANSWER_TAG] : []), ...(isTimeSensitive(group.question, answer) ? [TIME_SENSITIVE_TAG] : [])];
    const { data: same } = await supabase.from("personal_knowledge").select("id").eq("brand_id", brand.id).eq("title", title).limit(1);
    // Or the same question in other words (not for one post's own test).
    let existingId = (same?.[0] as { id?: string } | undefined)?.id;
    if (!existingId && group.posts.length > 1) {
      const { data: all } = await supabase.from("personal_knowledge").select("id, title, body").eq("brand_id", brand.id).eq("verified", true).limit(3000);
      const { matchSavedAnswer } = await import("@/lib/content/owner-questions-core");
      existingId = matchSavedAnswer(group.question, (all ?? []) as { id: string; title: string; body: string }[])?.id;
    }
    const { afterWordsChanged } = await import("@/lib/knowledge/topics");
    const { data: prior } = existingId ? await supabase.from("personal_knowledge").select("tags").eq("id", existingId).maybeSingle() : { data: null };
    const saved = existingId
      ? await supabase.from("personal_knowledge").update({ body: answer, tags: afterWordsChanged((prior?.tags ?? []) as string[], tags), verified: true }).eq("id", existingId)
      : await supabase.from("personal_knowledge").insert({ brand_id: brand.id, kind: "experience", title, body: answer, tags, provenance: "owner_confirmed", verified: true, created_by: user.id });
    if (existingId && !saved.error) {
      const { clearFingerprint } = await import("@/lib/knowledge/facts");
      await clearFingerprint(supabase, [existingId]);
    }
    if (saved.error) return { ok: false, message: saved.error.message };
    for (const id of await applyAnswerToPosts(supabase, brand.id, group.items, answer, open.byPost, user.id)) finished.add(id);
    answered += 1;
  }
  if (answered === 0) return { ok: false, message: "Nothing was saved: every answer box on this page was empty." };
  if (finished.size > 0) await enqueue(supabase, brand.id, [...finished]);
  recheckOtherPosts();
  revalidatePath("/", "layout");
  return { ok: true, message: `Saved ${answered} answer${answered === 1 ? "" : "s"} once each to your Personal knowledge and filled them into every post that asked.${finished.size ? ` ${finished.size} post${finished.size === 1 ? " needs" : "s need"} nothing more and ${finished.size === 1 ? "is" : "are"} being rewritten.` : ""}` };
}

// "Write without my details": the post's questions are closed and it is
// rewritten as an honest general post (retitled if its title promised the
// owner's own story). For one post (its own button) or the ticked ones.
export async function writeWithoutDetails(postId: string) {
  return skipQuestions([postId], "This post could not be found.");
}
export async function writeManyWithoutDetails(formData: FormData) {
  return skipQuestions(formData.getAll("ids").map(String), "Tick at least one post first.");
}

async function skipQuestions(chosen: string[], noneMessage: string) {
  const result = await skipQuestionsCore(chosen, noneMessage);
  go("/needs-me", result.ok ? "notice" : "error", result.message);
}

// "Write without my details", answered in place (Needs me does not reload).
export async function writeWithoutDetailsInPlace(ids: string[]): Promise<{ ok: boolean; message: string }> {
  return skipQuestionsCore(ids, "Tick at least one post first.");
}

async function skipQuestionsCore(chosen: string[], noneMessage: string): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can decide this." };
  const ids = [...new Set(chosen.filter((v) => /^[0-9a-f-]{36}$/i.test(v)))];
  if (ids.length === 0) return { ok: false, message: noneMessage };
  const user = await getUser();
  const supabase = await createClient();
  const { readOwnerQuestions, saveOwnerQuestions } = await import("@/lib/content/owner-questions");
  const { WITHOUT_DETAILS_NOTE } = await import("@/lib/content/owner-questions-core");
  const { data: rows } = await supabase.from("content_items").select("id, status").eq("brand_id", brand.id).in("id", ids);
  const posts = ((rows ?? []) as { id: string; status: string }[]).filter((r) => !["approved", "published"].includes(r.status));
  if (posts.length === 0) return { ok: false, message: "Those posts are already approved or published." };
  for (const post of posts) {
    const asked = await readOwnerQuestions(supabase, brand.id, post.id);
    if (asked && !asked.answered) await saveOwnerQuestions(supabase, { id: post.id, brand_id: brand.id }, { ...asked, answered: true, skipped: true }, { type: "user", id: user.id });
    await supabase.from("content_items").update({ revision_note: WITHOUT_DETAILS_NOTE, render_status: "none" }).eq("id", post.id).eq("brand_id", brand.id);
  }
  await enqueue(supabase, brand.id, posts.map((p) => p.id));
  revalidatePath("/", "layout");
  return { ok: true, message: `${posts.length} post${posts.length === 1 ? " is" : "s are"} being rewritten as general posts, without your own details. ${posts.length === 1 ? "It comes" : "They come"} back here for approval when ready.` };
}

async function confirmAnswers(chosen: string[], formData: FormData, noneMessage: string) {
  const path = "/needs-me";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can answer for their own experience.");
  const ids = [...new Set(chosen.filter((v) => /^[0-9a-f-]{36}$/i.test(v)))];
  if (ids.length === 0) go(path, "error", noneMessage);
  const user = await getUser();
  const supabase = await createClient();
  const done: string[] = [];
  const problems: string[] = [];
  let answers = 0;
  for (const id of ids) {
    const result = await saveOwnerAnswers(supabase, brand.id, user.id, id, formData, false);
    if (result.error) problems.push(result.error);
    else {
      done.push(id);
      answers += result.saved;
    }
  }
  if (done.length > 0) await enqueue(supabase, brand.id, done);
  if (done.length > 0) recheckOtherPosts();
  revalidatePath("/", "layout");
  if (done.length === 0) go(path, "error", problems[0] ?? "Nothing was saved.");
  go(
    path,
    "notice",
    `Confirmed ${answers} answer${answers === 1 ? "" : "s"} for ${done.length} post${done.length === 1 ? "" : "s"}. They are saved to your Personal knowledge and the post${done.length === 1 ? " is" : "s are"} being rewritten.${problems.length ? ` ${problems.length} could not be saved: ${problems[0]}` : ""}`,
  );
}

// One post's own buttons in a list (Approve, Reject, Rewrite, Schedule).
// They sit inside the list's form for ticked posts, so each is bound to its
// post and reads only that post's own fields; the list's "back" decides
// where the owner returns.
const backOf = (formData: FormData): string => {
  const raw = String(formData.get("back") ?? "/needs-me");
  return raw.startsWith("/") && !raw.startsWith("//") ? raw : "/needs-me";
};
const oneId = (id: string, back: string): string => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) go(back, "error", "That post was not found.");
  return id;
};

export async function approveOne(id: string, formData: FormData) {
  const back = backOf(formData);
  const one = new FormData();
  one.set("back", back);
  one.append("ids", oneId(id, back));
  return approveContent(one);
}

export async function rejectOne(id: string, formData: FormData) {
  const back = backOf(formData);
  const one = new FormData();
  one.set("back", back);
  one.append("ids", oneId(id, back));
  // The post's own reason, else the one typed in the list's bar, else a default.
  const reason = String(formData.get(`reason_${id}`) ?? "").trim() || String(formData.get("reason") ?? "").trim();
  if (reason) one.set("reason", reason);
  return bulkPosts("reject", one);
}

export async function rewriteOne(id: string, formData: FormData) {
  const back = backOf(formData);
  oneId(id, back);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(back, "error", "Only the brand owner can do this.");
  if (!adminConfigured()) go(back, "error", "The server is missing SUPABASE_SECRET_KEY, so AI production cannot run yet.");
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("status, title, quality_summary").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!data) go(back, "error", "That post was not found.");
  if (data.status === "published") go(back, "error", "A published post cannot be rewritten.");
  // An approved post is locked: it goes back for approval first, and its
  // waiting channels are cancelled, so nothing old goes out meanwhile.
  if (data.status === "approved") await sendBackForRewrite(supabase, brand.id, id);
  // The owner's own words if they wrote any; otherwise the reviewers' open points.
  const own = String(formData.get(`note_${id}`) ?? "").trim();
  const points = String(data.quality_summary ?? "").replace(/^Score \d+\/100 after \d+ attempts?\.\s*(Open points:\s*)?/i, "").trim();
  const note = own.length >= 3 ? own : `Rewrite it better, keeping what works:\n${points || "Stronger hook, more specific value, more natural voice."}`;
  await supabase.from("content_items").update({ revision_note: note.slice(0, 2000), render_status: "none" }).eq("id", id).eq("brand_id", brand.id);
  await enqueue(supabase, brand.id, [id]);
  revalidatePath("/", "layout");
  const { chatGptRewrite } = await import("@/lib/content/batch");
  const prompt = await chatGptRewrite(supabase, brand.id, id);
  if (prompt) go(prompt, "notice", "This post is written with ChatGPT, so no AI rewrites it. Your note is in its prompt below: copy the prompt into ChatGPT and paste the reply back.");
  go(back, "notice", `“${String(data.title ?? "").slice(0, 80)}” is being rewritten${own.length >= 3 ? " with your note" : ""}. It comes back for approval, with a new video, when ready.`);
}

async function sendBackForRewrite(supabase: Awaited<ReturnType<typeof createClient>>, brandId: string, id: string) {
  await supabase.from("content_items").update({ status: "ready_for_approval" }).eq("id", id).eq("brand_id", brandId).eq("status", "approved");
  await supabase.from("publish_jobs").update({ status: "canceled", error: "Sent back to be rewritten." }).eq("content_id", id).eq("brand_id", brandId).eq("status", "queued");
}

export async function scheduleOne(id: string, formData: FormData) {
  const back = backOf(formData);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(back, "error", "Only the brand owner can schedule publishing.");
  const supabase = await createClient();
  const result = await queuePublishing(supabase, brand, oneId(id, back), "auto");
  if (!result.ok) go(back, "error", result.message);
  if (result.runNow) await publishSoon(id, result.count);
  revalidatePath("/", "layout");
  go(back, "notice", result.message);
}

// Needs me → YouTube Collabs to add: the owner added the Collab in Studio.
export async function markCollabDone(videoId: string) {
  const back = "/needs-me";
  if (!/^[\w-]{6,20}$/.test(videoId)) go(back, "error", "That video was not found.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(back, "error", "Only the brand owner can do this.");
  const supabase = await createClient();
  const user = await getUser();
  const { COLLAB_DONE_ACTION } = await import("@/lib/social/collab-todo");
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: COLLAB_DONE_ACTION, entity_type: "brand", entity_id: brand.id, details: { videoId } });
  revalidatePath("/", "layout");
  go(back, "notice", "Marked done.");
}

// "Stop reminding me" (or "Remind me again") for YouTube Collabs.
export async function setCollabReminders(on: boolean) {
  const back = on ? "/settings#collaborators" : "/needs-me";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(back, "error", "Only the brand owner can do this.");
  const supabase = await createClient();
  const user = await getUser();
  const { COLLAB_REMIND_ACTION } = await import("@/lib/social/collab-todo");
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: COLLAB_REMIND_ACTION, entity_type: "brand", entity_id: brand.id, details: { on } });
  revalidatePath("/", "layout");
  go(back, "notice", on ? "You will be reminded to add your collaborator to each video on YouTube." : "No more YouTube reminders. Your collaborator's @handle is still written in each video's description, and Instagram invites them by itself.");
}
