"use server";

import { revalidatePath } from "next/cache";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { FORMATS, OWN_ROLE, OWNER_TIME_ACTION, REFERENCE_ROLE, parseLinks, parseTime, postToMove, referenceBrief, selfApproves, type When, type Writer } from "@/lib/content/new-post-core";

type Result = { ok: boolean; message: string; href?: string };
const UUID = /^[0-9a-f-]{36}$/i;

// "New post": one post on its own. Campaign optional; written by the app's
// AI, by the owner with ChatGPT, or by the owner; dated at the next free
// posting time, a day (and time) the owner picks, today, or not at all (the
// reserve shelf). References (notes, links, pictures) guide the writer; the
// owner's own photos and clips go into the video.
export async function createSinglePost(formData: FormData): Promise<Result> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to add posts." };
  const text = (key: string, max: number) => String(formData.get(key) ?? "").replace(/\r/g, "").trim().slice(0, max);
  const title = text("title", 200).replace(/\s+/g, " ");
  if (title.length < 4) return { ok: false, message: "Give the post a topic or title (at least 4 characters)." };
  const format = (FORMATS as readonly string[]).includes(text("format", 20)) ? text("format", 20) : "short_video";
  const writer = (["ai", "chat", "self"].includes(text("writer", 10)) ? text("writer", 10) : "ai") as Writer;
  const when = (["next", "today", "date", "none"].includes(text("when", 10)) ? text("when", 10) : "next") as When;
  const notes = text("notes", 4000);
  const links = parseLinks(`${text("links", 3000)}\n${notes}`);
  const ids = (key: string) => [...new Set(formData.getAll(key).map(String).filter((id) => UUID.test(id)))].slice(0, 12);
  const ownIds = ids("own");
  const refIds = ids("reference").filter((id) => !ownIds.includes(id));
  const supabase = await createClient();
  const user = await getUser();

  // The campaign, when one was chosen, must be this brand's.
  const campaignPick = text("campaign_id", 40);
  let campaignId: string | null = null;
  if (UUID.test(campaignPick)) {
    const { data: c } = await supabase.from("campaigns").select("id").eq("id", campaignPick).eq("brand_id", brand.id).maybeSingle();
    if (!c) return { ok: false, message: "That campaign was not found." };
    campaignId = c.id as string;
  }

  // The pictures and clips, only this brand's.
  const allAssetIds = [...ownIds, ...refIds];
  const { data: assetRows } = allAssetIds.length ? await supabase.from("media_assets").select("id, title, description, kind").eq("brand_id", brand.id).in("id", allAssetIds) : { data: [] };
  const assets = new Map(((assetRows ?? []) as { id: string; title: string | null; description: string | null; kind: string }[]).map((a) => [a.id, a]));
  const own = ownIds.filter((id) => assets.has(id) && ["image", "video"].includes(assets.get(id)!.kind));
  const refs = refIds.filter((id) => assets.has(id));

  // The day.
  const { brandSchedule } = await import("@/lib/social/queue-publishing");
  const { dateInZone, nextFreeSlot } = await import("@/lib/content/posting-schedule");
  const schedule = await brandSchedule(supabase, brand.id, brand.timezone);
  const today = dateInZone(new Date(), schedule.timezone);
  let date: string | null = null;
  const time = when === "date" ? parseTime(text("time", 5)) : null;
  if (when === "today") date = today;
  else if (when === "date") {
    const asked = text("date", 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asked)) return { ok: false, message: "Choose the day for the post." };
    if (asked < today) return { ok: false, message: "That day has passed. Choose today or a later day." };
    date = asked;
  } else if (when === "next") {
    const { data: upcoming } = await supabase.from("content_items").select("proposed_date").eq("brand_id", brand.id).gte("proposed_date", today).neq("status", "rejected").limit(2000);
    const taken = new Map<string, number>();
    for (const r of (upcoming ?? []) as { proposed_date: string }[]) taken.set(r.proposed_date, (taken.get(r.proposed_date) ?? 0) + 1);
    date = nextFreeSlot(schedule, new Date(), taken).date;
  }

  // A full day the owner chose: the newest planned post there makes room.
  let movedNote = "";
  if (date && (when === "today" || when === "date")) {
    const { readCapacity } = await import("@/lib/campaigns/calendar");
    const { firstFreeDays } = await import("@/lib/campaigns/calendar-core");
    const { capacity } = await readCapacity(supabase, { id: brand.id, timezone: schedule.timezone });
    const { data: onDay } = await supabase.from("content_items").select("id, title, status, created_at").eq("brand_id", brand.id).eq("proposed_date", date).neq("status", "rejected").limit(50);
    const dayRows = (onDay ?? []) as { id: string; title: string; status: string; created_at: string }[];
    if (capacity(date) > 0 && dayRows.length >= capacity(date)) {
      const dayIds = dayRows.map((r) => r.id);
      const { OWNER_DATE_ACTION } = await import("@/lib/campaigns/calendar-core");
      const [{ data: jobs }, { data: dated }] = await Promise.all([
        supabase.from("publish_jobs").select("content_id").in("content_id", dayIds).in("status", ["queued", "publishing", "published"]),
        supabase.from("audit_logs").select("entity_id").eq("brand_id", brand.id).eq("action", OWNER_DATE_ACTION).in("entity_id", dayIds),
      ]);
      const scheduled = new Set(((jobs ?? []) as { content_id: string }[]).map((j) => j.content_id));
      const ownerDated = new Set(((dated ?? []) as { entity_id: string }[]).map((r) => r.entity_id));
      const moveId = postToMove(dayRows.map((r) => ({ id: r.id, status: r.status, createdAt: r.created_at, scheduled: scheduled.has(r.id), ownerDated: ownerDated.has(r.id) })));
      if (moveId) {
        const { data: upcoming } = await supabase.from("content_items").select("proposed_date").eq("brand_id", brand.id).gt("proposed_date", date).neq("status", "rejected").limit(2000);
        const taken = new Map<string, number>();
        for (const r of (upcoming ?? []) as { proposed_date: string }[]) taken.set(r.proposed_date, (taken.get(r.proposed_date) ?? 0) + 1);
        const [to] = firstFreeDays(date, 1, capacity, taken);
        if (to) {
          await supabase.from("content_items").update({ proposed_date: to }).eq("id", moveId).eq("brand_id", brand.id);
          const moved = dayRows.find((r) => r.id === moveId)!;
          movedNote = ` “${moved.title.slice(0, 60)}” moved to ${to} to make room.`;
        }
      } else {
        movedNote = " That day was full of scheduled posts, so this one goes at an extra time.";
      }
    }
  }

  // The owner's notes, links and what the reference pictures show: the
  // writer's brief (the app's AI and the ChatGPT prompt both read it).
  const angle = referenceBrief({ notes, links, pictures: refs.map((id) => ({ title: assets.get(id)!.title ?? "", description: assets.get(id)!.description })) });
  const { data: idea } = await supabase
    .from("ideas")
    .insert({ brand_id: brand.id, title, angle: angle || null, origin: "owner", status: "used", source_url: links[0] ?? null, campaign_id: campaignId, created_by: user.id })
    .select("id")
    .single();
  const ideaId = (idea?.id as string | undefined) ?? null;

  // The post itself.
  let id: string;
  let message: string;
  let href: string;
  if (writer === "self") {
    const script = text("script", 6000);
    if (script.length < 20) return { ok: false, message: "Write the script (a few sentences at least), or choose “The app's AI” or “Me with ChatGPT”." };
    const hashtags = [...new Set(text("hashtags", 400).split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter((h) => /^[\p{L}\p{N}_]{2,40}$/u.test(h)))].slice(0, 12);
    const { createOwnerPost } = await import("@/lib/content/owner-post");
    const made = await createOwnerPost(supabase, brand, user.id, { title, format, pillarId: null, hook: text("hook", 300), script, caption: text("caption", 2200), hashtags });
    if (!made.ok || !made.id) return { ok: false, message: made.message };
    id = made.id;
    await supabase.from("content_items").update({ proposed_date: date, campaign_id: campaignId, idea_id: ideaId }).eq("id", id).eq("brand_id", brand.id);
    // Written by the owner: when the rules find nothing to fix it is approved
    // at once and its video is made (the owner only watches and schedules it).
    const { data: row } = await supabase.from("content_items").select("status, quality_score, quality_blocked").eq("id", id).maybeSingle();
    if (brand.role === "owner" && row && selfApproves(Number(row.quality_score ?? 0), Boolean(row.quality_blocked))) {
      const { error } = await supabase.from("content_items").update({ status: "approved" }).eq("id", id).eq("brand_id", brand.id);
      if (!error) {
        const { startBuildOnApproval } = await import("@/lib/media/build-on-approval");
        await startBuildOnApproval([id]);
        message = `Saved and approved (the rules gave it ${row.quality_score}/100). Its ${format === "carousel" ? "slides are" : "video is"} being made now; watch it and schedule it when it is ready.`;
      } else message = made.message;
    } else message = made.message;
    href = `/content/${id}`;
  } else {
    const { withPillar } = await import("@/lib/content/pillar-fill");
    const { data: created, error } = await supabase
      .from("content_items")
      .insert(await withPillar(supabase, { brand_id: brand.id, idea_id: ideaId, campaign_id: campaignId, title, format, language: brand.primary_language || "English", status: "draft", proposed_date: date, created_by: user.id }))
      .select("id")
      .single();
    if (error || !created) return { ok: false, message: error?.message ?? "The post could not be created." };
    id = created.id as string;
    if (writer === "ai") {
      const { enqueue } = await import("@/lib/content/queue");
      await enqueue(supabase, brand.id, [id]);
      message = "Created. The app's AI is writing it now; it waits for your approval in Needs me when ready.";
      href = `/content/${id}`;
    } else {
      // Kept for ChatGPT: the app's AI leaves it alone for three days.
      const { claimPosts } = await import("@/lib/content/batch");
      await claimPosts(supabase, brand.id, user.id, [id]);
      message = "Created. Copy its prompt into ChatGPT and paste the answer back here.";
      href = `/content/batch?post=${id}`;
    }
  }

  // The owner's photos and clips for the video, and the reference pictures.
  const links_ = [
    ...own.map((assetId, i) => ({ content_id: id, asset_id: assetId, sort_order: i, role: OWN_ROLE })),
    ...refs.map((assetId, i) => ({ content_id: id, asset_id: assetId, sort_order: 100 + i, role: REFERENCE_ROLE })),
  ];
  if (links_.length > 0) await supabase.from("content_assets").insert(links_);

  // "Also make carousel slides" (video posts).
  if (formData.get("extra_slides") === "on" && format !== "carousel") {
    const { EXTRA_SLIDES_ACTION } = await import("@/lib/media/extra-slides-core");
    await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: EXTRA_SLIDES_ACTION, entity_type: "content_item", entity_id: id, details: { on: true, text: null } });
  }

  // A day (or time) the owner chose stays where it is.
  if (date && (when === "today" || when === "date")) {
    const { OWNER_DATE_ACTION } = await import("@/lib/campaigns/calendar-core");
    await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: OWNER_DATE_ACTION, entity_type: "content_item", entity_id: id, details: { date } });
    if (time) await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: OWNER_TIME_ACTION, entity_type: "content_item", entity_id: id, details: { date, time } });
  }

  revalidatePath("/", "layout");
  const day = date ? ` Planned for ${date}${time ? ` at ${time}` : ""}.` : " No date: it joins the Reserve shelf once ready.";
  return { ok: true, message: `${message}${day}${movedNote}`, href };
}

// The post page's campaign choice: add a post to a campaign, move it, or take
// it out (a single post).
export async function setPostCampaign(postId: string, formData: FormData): Promise<Result> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to change posts." };
  if (!UUID.test(postId)) return { ok: false, message: "Post not found." };
  const pick = String(formData.get("campaign_id") ?? "");
  const supabase = await createClient();
  let campaignId: string | null = null;
  if (UUID.test(pick)) {
    const { data: c } = await supabase.from("campaigns").select("id, name").eq("id", pick).eq("brand_id", brand.id).maybeSingle();
    if (!c) return { ok: false, message: "That campaign was not found." };
    campaignId = c.id as string;
  }
  const { error } = await supabase.from("content_items").update({ campaign_id: campaignId }).eq("id", postId).eq("brand_id", brand.id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: campaignId ? "Added to the campaign." : "Now a single post (not in a campaign)." };
}

// Several ticked posts at once: into one campaign, or out of any.
export async function groupIntoCampaign(formData: FormData): Promise<Result> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to change posts." };
  const postIds = [...new Set(formData.getAll("ids").map(String).filter((id) => UUID.test(id)))];
  if (postIds.length === 0) return { ok: false, message: "Tick at least one post first." };
  const pick = String(formData.get("campaign_id") ?? "");
  const supabase = await createClient();
  let campaignId: string | null = null;
  let name = "";
  if (UUID.test(pick)) {
    const { data: c } = await supabase.from("campaigns").select("id, name").eq("id", pick).eq("brand_id", brand.id).maybeSingle();
    if (!c) return { ok: false, message: "That campaign was not found." };
    campaignId = c.id as string;
    name = String(c.name ?? "");
  } else if (pick !== "none") return { ok: false, message: "Choose a campaign (or “Not in a campaign”)." };
  const { error } = await supabase.from("content_items").update({ campaign_id: campaignId }).in("id", postIds).eq("brand_id", brand.id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: campaignId ? `${postIds.length} post${postIds.length === 1 ? "" : "s"} added to “${name}”.` : `${postIds.length} post${postIds.length === 1 ? "" : "s"} taken out of their campaign.` };
}

// "Also make carousel slides" on a video post: on or off, and the slides'
// words (left as drawn from the script unless the owner changed them).
export async function setExtraSlides(postId: string, formData: FormData): Promise<Result> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, message: "You do not have permission to change posts." };
  if (!UUID.test(postId)) return { ok: false, message: "Post not found." };
  const supabase = await createClient();
  const { data: post } = await supabase.from("content_items").select("id, title, hook, script, format, status").eq("id", postId).eq("brand_id", brand.id).maybeSingle();
  if (!post) return { ok: false, message: "Post not found." };
  const { EXTRA_SLIDES_ACTION, isVideoFormat, slidesFromScript } = await import("@/lib/media/extra-slides-core");
  if (!isVideoFormat(post.format)) return { ok: false, message: "Only video posts take extra carousel slides (a carousel post has its own)." };
  if (post.status === "published") return { ok: false, message: "This post is already published." };
  const on = formData.get("on") === "on";
  const typed = String(formData.get("text") ?? "").replace(/\r/g, "").trim().slice(0, 4000);
  const drawn = slidesFromScript({ title: String(post.title ?? ""), hook: String(post.hook ?? ""), script: String(post.script ?? "") });
  // Unchanged words are not kept, so the slides follow the script when it is rewritten.
  const text = typed && typed.replace(/\s+/g, " ") !== drawn.replace(/\s+/g, " ") ? typed : null;
  const user = await getUser();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: EXTRA_SLIDES_ACTION, entity_type: "content_item", entity_id: postId, details: { on, text } });
  if (error) return { ok: false, message: error.message };
  let message: string;
  if (!on) {
    await supabase.from("content_items").update({ slides_status: "none", slides_error: null, slide_asset_ids: [] }).eq("id", postId).eq("brand_id", brand.id);
    message = "No carousel slides: only the video goes out.";
  } else if (post.status === "approved") {
    const { queueExtraSlides } = await import("@/lib/media/extra-slides");
    await queueExtraSlides(supabase, postId);
    message = "The carousel slides are being drawn now (a few minutes). They go out on Instagram and Facebook as a carousel next to the video.";
  } else {
    message = "Saved. The carousel slides are drawn when you approve the script, and go out on Instagram and Facebook next to the video.";
  }
  revalidatePath(`/content/${postId}`);
  return { ok: true, message };
}
