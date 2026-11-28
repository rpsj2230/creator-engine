"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import type { Proposal } from "@/lib/campaigns/strategy";
import { requestIdeas, requestProposals } from "@/lib/campaigns/proposals";
import { googleNewsFeedUrl } from "@/lib/research/feed";
import { enqueue } from "@/lib/content/queue";
import { distinctColor } from "@/lib/campaigns/types";
import { startAiTask } from "@/lib/ai-task";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

function go(path: string, kind: "error" | "notice", message: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

// Accepting a suggestion creates the campaign with its media, research topics,
// ideas and planned posts. The posts are then written and reviewed automatically,
// and still need your approval before they are scheduled.
export async function acceptProposal(formData: FormData) {
  const id = String(formData.get("id"));
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("/campaigns", "error", "Only the brand owner can accept campaigns.");
  const user = await getUser();
  const supabase = await createClient();

  const { data: row } = await supabase.from("campaign_proposals").select("id, payload, status").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!row || row.status !== "proposed") go("/campaigns", "error", "This suggestion is no longer open.");
  const p = row.payload as Proposal;

  const { data: campaign, error } = await supabase
    .from("campaigns")
    .insert({
      brand_id: brand.id,
      name: p.name,
      objective: p.objective || null,
      brief: p.brief || null,
      status: "planning",
      // Its own colour, different from the brand's other running campaigns.
      color: distinctColor(((await supabase.from("campaigns").select("color").eq("brand_id", brand.id).not("status", "in", "(done,archived)")).data ?? []).map((c) => (c as { color: string | null }).color)),
      pillar_id: p.pillarId,
      starts_on: p.startDate,
      ends_on: p.endDate,
      target_count: p.targetCount,
      audience: p.audience || null,
      key_points: p.keyPoints || null,
      examples: p.examples || null,
      avoid_notes: p.avoidNotes || null,
      call_to_action: p.callToAction || null,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error || !campaign) go("/campaigns", "error", error?.message ?? "Could not create the campaign.");
  // Suggested in ChatGPT: written there too (its posts wait for their scripts).
  const chat = p.writing === "chat";
  if (chat) {
    const { saveCampaignWriting } = await import("@/lib/campaigns/writing");
    await saveCampaignWriting(supabase, brand.id, user.id, campaign.id, "chat");
  }

  if (p.mediaIds.length > 0) {
    const { data: assets } = await supabase.from("media_assets").select("id").eq("brand_id", brand.id).in("id", p.mediaIds);
    if (assets && assets.length > 0) {
      await supabase.from("campaign_assets").insert(assets.map((a) => ({ campaign_id: campaign.id, asset_id: a.id, added_by: user.id })));
    }
  }

  for (const topic of p.researchTopics) {
    await supabase.from("research_sources").insert({
      brand_id: brand.id,
      campaign_id: campaign.id,
      pillar_id: p.pillarId,
      name: `News: ${topic}`.slice(0, 120),
      url: googleNewsFeedUrl(topic, "IN"),
    });
  }

  const { data: ideas } = await supabase
    .from("ideas")
    .insert(
      p.ideaTitles.map((title, i) => ({
        brand_id: brand.id,
        campaign_id: campaign.id,
        pillar_id: p.pillarId,
        title,
        // What the idea teaches (and, for a concept explainer, its depth points).
        ...(p.ideaAngles?.[i] ? { angle: p.ideaAngles[i] } : {}),
        origin: "agent",
        status: "new",
        created_by: user.id,
      })),
    )
    .select("id, title");

  // Never a post that repeats one already made or planned (in any campaign).
  const { dropRepeatIdeas } = await import("@/lib/content/repeats-server");
  const available = (await dropRepeatIdeas(supabase, brand.id, (ideas ?? []) as { id: string; title: string }[])).keep;
  // Dated around every post already on the calendar, from any campaign.
  const { datesForPosts } = await import("@/lib/campaigns/calendar");
  const dates = await datesForPosts(supabase, brand, p.startDate, p.endDate, Math.min(p.targetCount, available.length));
  const pick = available.slice(0, dates.length);
  if (pick.length > 0) {
    // Each idea's format, when the suggestion gave one.
    const formatOf = new Map(p.ideaTitles.map((t, i) => [t.toLowerCase(), p.ideaFormats?.[i] ?? null] as const));
    const { withPillars } = await import("@/lib/content/pillar-fill");
    const { data: posts } = await supabase.from("content_items").insert(
      await withPillars(
        supabase,
        pick.map((idea, i) => ({
          brand_id: brand.id,
          campaign_id: campaign.id,
          idea_id: idea.id,
          pillar_id: p.pillarId,
          title: idea.title,
          ...(formatOf.get(idea.title.toLowerCase()) ? { format: formatOf.get(idea.title.toLowerCase()) } : {}),
          language: brand.primary_language,
          proposed_date: dates[i],
          created_by: user.id,
        })),
      ),
    ).select("id");
    await supabase.from("ideas").update({ status: "used" }).in("id", pick.map((i) => i.id));
    // Every planned post starts being written now, in the background.
    await enqueue(supabase, brand.id, (posts ?? []).map((post) => post.id));
  }

  await supabase
    .from("campaign_proposals")
    .update({ status: "accepted", campaign_id: campaign.id, decided_by: user.id, decided_at: new Date().toISOString() })
    .eq("id", id);
  revalidatePath("/", "layout");
  if (chat) go(`/campaigns/${campaign.id}`, "notice", `Campaign created with ${pick.length} planned post${pick.length === 1 ? "" : "s"}, written with ChatGPT: press Get the scripts on this page, copy each prompt into ChatGPT and paste the reply back.`);
  go(`/campaigns/${campaign.id}`, "notice", `Campaign created with ${pick.length} planned post${pick.length === 1 ? "" : "s"}. They are being written in the background, and you will be notified as each is ready for review.`);
}

export async function rejectProposal(formData: FormData) {
  const id = String(formData.get("id"));
  const back = formData.get("back") === "/needs-me" ? "/needs-me" : "/campaigns";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(back, "error", "Only the brand owner can reject suggestions.");
  const user = await getUser();
  const supabase = await createClient();
  const { error } = await supabase
    .from("campaign_proposals")
    .update({ status: "rejected", decided_by: user.id, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("brand_id", brand.id);
  if (error) go(back, "error", error.message);
  revalidatePath("/campaigns");
  revalidatePath("/needs-me");
  go(back, "notice", "Suggestion dismissed.");
}

// The AI's work runs in the background: the button answers at once, the page
// shows that the AI is working and updates itself, and the bell says when the
// suggestions are ready. Free models often take one to three minutes.
export async function requestProposalsAction(formData?: FormData) {
  const direction = String(formData?.get("direction") ?? "").replace(/\s+/g, " ").trim().slice(0, 1500);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("/campaigns", "error", "Only the brand owner can ask for suggestions.");
  const user = await getUser();
  const { started } = await startAiTask(await taskClient(), {
    brandId: brand.id,
    userId: user.id,
    kind: "campaign_suggestions",
    link: "/campaigns",
    // requestProposals tells the owner itself, as it does for the monthly run.
    notify: false,
    work: async () => {
      const result = await requestProposals(brand.id, user.id, direction || undefined);
      return result.ok ? { ok: true, message: `${result.count} new suggestion${result.count === 1 ? "" : "s"} ready for review below.` } : { ok: false, message: result.error };
    },
  });
  go("/campaigns", "notice", started ? "Asked the AI for new suggestions. It is working on them now; this page updates by itself when they are ready." : "The AI is already preparing suggestions; this page updates by itself when they are ready.");
}

export async function requestIdeasAction(formData: FormData) {
  const id = String(formData.get("campaign_id"));
  const path = `/campaigns/${id}`;
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go(path, "error", "Only the brand owner can ask the AI to fill a campaign.");
  const user = await getUser();
  const { started } = await startAiTask(await taskClient(), {
    brandId: brand.id,
    userId: user.id,
    kind: "campaign_ideas",
    scopeId: id,
    link: path,
    work: async () => {
      const result = await requestIdeas(brand.id, user.id, id);
      return result.ok ? { ok: true, message: `${result.count} ideas generated for the campaign. Plan posts from them when ready.` } : { ok: false, message: result.error };
    },
  });
  go(path, "notice", started ? "Asked the AI for ideas. It is working on them now; this page updates by itself when they are ready." : "The AI is already preparing ideas for this campaign; this page updates by itself.");
}

// The service connection when it is set up (the work outlives the request),
// else the signed-in owner's.
async function taskClient() {
  return adminConfigured() ? createAdminClient() : await createClient();
}
