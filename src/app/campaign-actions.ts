"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { defaultWindow } from "@/lib/campaigns/schedule";
import { enqueue } from "@/lib/content/queue";
import { distinctColor } from "@/lib/campaigns/types";

function go(path: string, kind: "error" | "notice", message: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

async function editorContext(path: string) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) go(path, "error", "You do not have permission to edit this brand.");
  return { brand, user: await getUser(), supabase: await createClient() };
}

const dateish = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());
const optId = z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable());

const campaignInput = z.object({
  name: z.string().trim().min(2, "Give the campaign a name.").max(120),
  brief: z.string().trim().max(5000).optional(),
  objective: z.string().trim().max(2000).optional(),
  status: z.enum(["planning", "active", "paused", "done", "archived"]),
  starts_on: dateish,
  ends_on: dateish,
  target_count: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().positive().max(500).nullable()),
  audience: z.string().trim().max(500).optional(),
  key_points: z.string().trim().max(3000).optional(),
  examples: z.string().trim().max(3000).optional(),
  avoid_notes: z.string().trim().max(1500).optional(),
  call_to_action: z.string().trim().max(500).optional(),
  color: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.string().regex(/^#[0-9a-fA-F]{6}$/, "Choose a colour.").optional()),
});

// A colour no running campaign of the brand has yet.
async function freshColor(supabase: Awaited<ReturnType<typeof createClient>>, brandId: string): Promise<string> {
  const { data } = await supabase.from("campaigns").select("color").eq("brand_id", brandId).not("status", "in", "(done,archived)");
  return distinctColor(((data ?? []) as { color: string | null }[]).map((c) => c.color));
}

export async function createCampaign(formData: FormData) {
  const parsed = campaignInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go("/campaigns/new", "error", parsed.error.issues[0].message);
  const pillar = optId.safeParse(formData.get("pillar_id"));
  const { brand, user, supabase } = await editorContext("/campaigns/new");
  const { data, error } = await supabase
    .from("campaigns")
    .insert({ brand_id: brand.id, ...parsed.data, color: parsed.data.color ?? (await freshColor(supabase, brand.id)), brief: parsed.data.brief || null, objective: parsed.data.objective || null, pillar_id: pillar.success ? pillar.data : null, created_by: user.id })
    .select("id")
    .single();
  if (error || !data) go("/campaigns/new", "error", error?.message ?? "Could not create the campaign.");
  if (formData.get("writing") === "chat") {
    const { saveCampaignWriting } = await import("@/lib/campaigns/writing");
    await saveCampaignWriting(supabase, brand.id, user.id, data.id, "chat");
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${data.id}`);
}

export async function updateCampaign(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/campaigns/${id}`;
  const parsed = campaignInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go(path, "error", parsed.error.issues[0].message);
  const pillar = optId.safeParse(formData.get("pillar_id"));
  const { brand, supabase } = await editorContext(path);
  const { data: before } = await supabase.from("campaigns").select("starts_on, ends_on").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  // Who plans and writes it: saved when it changes.
  const writingChoice = formData.get("writing") === "chat" ? "chat" : formData.get("writing") === "app" ? "app" : null;
  if (writingChoice) {
    const { readCampaignWriting, saveCampaignWriting } = await import("@/lib/campaigns/writing");
    const current = (await readCampaignWriting(supabase, brand.id)).get(id) ?? "app";
    if (current !== writingChoice) await saveCampaignWriting(supabase, brand.id, (await getUser()).id, id, writingChoice);
  }
  const { error } = await supabase
    .from("campaigns")
    .update({ ...parsed.data, brief: parsed.data.brief || null, objective: parsed.data.objective || null, pillar_id: pillar.success ? pillar.data : null })
    .eq("id", id)
    .eq("brand_id", brand.id);
  if (error) go(path, "error", error.message);
  // New dates: the posts not approved yet move onto them (at most three a day).
  let moved = 0;
  const datesChanged = before && (before.starts_on !== parsed.data.starts_on || before.ends_on !== parsed.data.ends_on);
  if (datesChanged && formData.get("respread") === "on") {
    const { respreadCampaignPosts } = await import("@/lib/campaigns/respread");
    moved = await respreadCampaignPosts(supabase, brand.id, id, { start: parsed.data.starts_on, end: parsed.data.ends_on });
  }
  revalidatePath("/campaigns");
  revalidatePath("/", "layout");
  go(path, "notice", moved > 0 ? `Campaign saved. ${moved} post${moved === 1 ? " was" : "s were"} moved onto the new dates, at most three a day.` : "Campaign saved.");
}

export async function deleteCampaign(formData: FormData) {
  const { brand, supabase } = await editorContext("/campaigns");
  const { error } = await supabase.from("campaigns").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) go("/campaigns", "error", error.message);
  revalidatePath("/campaigns");
  go("/campaigns", "notice", "Campaign removed. Its posts were kept, now without a campaign.");
}

export async function attachAsset(formData: FormData) {
  const campaignId = String(formData.get("campaign_id"));
  const path = `/campaigns/${campaignId}`;
  const { user, supabase } = await editorContext(path);
  const { error } = await supabase.from("campaign_assets").insert({ campaign_id: campaignId, asset_id: String(formData.get("asset_id")), added_by: user.id });
  if (error && error.code !== "23505") go(path, "error", error.message);
  revalidatePath(path);
  redirect(path);
}

export async function detachAsset(formData: FormData) {
  const campaignId = String(formData.get("campaign_id"));
  const path = `/campaigns/${campaignId}`;
  const { supabase } = await editorContext(path);
  await supabase.from("campaign_assets").delete().eq("campaign_id", campaignId).eq("asset_id", String(formData.get("asset_id")));
  revalidatePath(path);
  redirect(path);
}

const postInput = z.object({ title: z.string().trim().min(3, "Give the post a title.").max(200) });

export async function createCampaignPost(formData: FormData) {
  const campaignId = String(formData.get("campaign_id"));
  const path = `/campaigns/${campaignId}`;
  const parsed = postInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go(path, "error", parsed.error.issues[0].message);
  const pillar = optId.safeParse(formData.get("pillar_id"));
  const { brand, user, supabase } = await editorContext(path);
  const { withPillar } = await import("@/lib/content/pillar-fill");
  const { data, error } = await supabase
    .from("content_items")
    .insert(await withPillar(supabase, { brand_id: brand.id, campaign_id: campaignId, pillar_id: pillar.success ? pillar.data : null, title: parsed.data.title, language: brand.primary_language, created_by: user.id }))
    .select("id")
    .single();
  if (error || !data) go(path, "error", error?.message ?? "Could not create the post.");
  // The AI writes it from the title straight away (in a campaign written
  // with ChatGPT it waits for its script instead); the words can be edited
  // before approving.
  await enqueue(supabase, brand.id, [data.id]);
  revalidatePath("/", "layout");
  const { readCampaignWriting } = await import("@/lib/campaigns/writing");
  if ((await readCampaignWriting(supabase, brand.id)).get(campaignId) === "chat") {
    go(`/campaigns/${campaignId}`, "notice", "Post added. Get its script with ChatGPT: Get the scripts, above.");
  }
  go(`/content/${data.id}`, "notice", "Post added. It is being written from your title now; you are notified when it is ready for review.");
}

// Turns a campaign's own ideas into planned posts, spread across its dates.
// Shortlisted ideas go first. Only real ideas are used; nothing is invented.
export async function planCampaignPosts(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/campaigns/${id}`;
  const { brand, user, supabase } = await editorContext(path);
  const { data: campaign } = await supabase
    .from("campaigns")
    .select("id, starts_on, ends_on, target_count")
    .eq("id", id)
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (!campaign) go(path, "error", "Campaign not found.");

  const requested = Number(formData.get("count"));
  const count = Math.min(60, Math.max(1, Number.isInteger(requested) && requested > 0 ? requested : campaign.target_count ?? 10));

  const { data: ideas, error: ideasError } = await supabase
    .from("ideas")
    .select("id, title, pillar_id, status")
    .eq("campaign_id", id)
    .eq("brand_id", brand.id)
    .in("status", ["shortlisted", "new"]);
  if (ideasError) go(path, "error", ideasError.message);
  const ordered = [...(ideas ?? [])].sort((a, b) => Number(b.status === "shortlisted") - Number(a.status === "shortlisted"));
  // Never a post that repeats one already made or planned (in any campaign).
  const { dropRepeatIdeas } = await import("@/lib/content/repeats-server");
  const { keep, dropped } = await dropRepeatIdeas(supabase, brand.id, ordered);
  const pick = keep.slice(0, count);
  if (pick.length === 0) go(path, "error", "No ideas for this campaign yet. Save ideas from its research, or add your own.");

  const window = defaultWindow(new Date(), campaign.starts_on, campaign.ends_on);
  // Dated around every post already on the calendar, from any campaign.
  const { datesForPosts } = await import("@/lib/campaigns/calendar");
  const dates = await datesForPosts(supabase, brand, window.start, window.end, pick.length);
  const { withPillars } = await import("@/lib/content/pillar-fill");
  const { data: planned, error } = await supabase.from("content_items").insert(
    await withPillars(supabase, pick.map((idea, i) => ({
      brand_id: brand.id,
      campaign_id: id,
      idea_id: idea.id,
      pillar_id: idea.pillar_id,
      title: idea.title,
      language: brand.primary_language,
      proposed_date: dates[i],
      created_by: user.id,
    }))),
  ).select("id");
  if (error) go(path, "error", error.message);
  await supabase.from("ideas").update({ status: "used" }).in("id", pick.map((i) => i.id));
  await enqueue(supabase, brand.id, (planned ?? []).map((post) => post.id));

  revalidatePath("/", "layout");
  const short = count - pick.length;
  go(
    path,
    "notice",
    `Made ${pick.length} post${pick.length === 1 ? "" : "s"} from ideas, spread over the campaign's dates. They are being written now; you are notified as each is ready for review.${dropped.length > 0 ? ` ${dropped.length} idea${dropped.length === 1 ? " was" : "s were"} left out as repeating a post you already have (for example “${dropped[0].title.slice(0, 60)}” ≈ “${dropped[0].like.slice(0, 60)}”).` : ""}${short > 0 ? ` Only ${pick.length} ideas were waiting, so ${short} more need ideas first (step 2).` : ""}`,
  );
}

// The owner's choice when a campaign's posts do not fit its dates: keep the
// extra posts on full days (extra posting times), move them after the
// campaign (its end date follows), bring posts dated outside back inside, or
// extend the campaign to cover them. Answered in place.
export async function campaignDatesChoice(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to change campaigns." };
  const id = String(formData.get("campaign_id") ?? "");
  const choice = String(formData.get("choice") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "That campaign was not found." };
  const supabase = await createClient();
  const { data: campaign } = await supabase.from("campaigns").select("id, name, starts_on, ends_on").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!campaign) return { ok: false, message: "That campaign was not found." };
  const cal = await import("@/lib/campaigns/calendar");
  const fit = await cal.campaignDates(supabase, brand, campaign as { id: string; name: string; starts_on: string | null; ends_on: string | null });
  const user = await getUser();
  let message: string;
  if (choice === "keep") message = await cal.keepExtraPosts(supabase, brand, fit, user.id);
  else if (choice === "after") message = await cal.moveExtraAfter(supabase, brand, fit);
  else if (choice === "inside") {
    const result = await cal.bringInside(supabase, brand, fit, user.id);
    message = result.message;
    // Posts already sent to the channels get their new day's posting time
    // (an extra time on a full day, since the owner chose these days).
    if (result.rescheduled.length) {
      const { queuePublishing } = await import("@/lib/social/queue-publishing");
      const problems: string[] = [];
      for (const id of result.rescheduled) {
        const queued = await queuePublishing(supabase, brand, id, "date");
        if (!queued.ok) problems.push(queued.message);
      }
      if (problems.length) message += ` Not scheduled again: ${[...new Set(problems)].slice(0, 2).join("; ")}`;
    }
  }
  else if (choice === "extend") message = await cal.extendToFit(supabase, brand, fit);
  else return { ok: false, message: "Choose one of the options." };
  revalidatePath("/", "layout");
  return { ok: true, message };
}
