import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateVoiceover } from "@/lib/media/voiceover";
import { voiceAvailable } from "@/lib/media/tts";
import { standIn } from "./fallback";

// A slot counts as "about to be empty" when its date is this close.
const SLOT_WINDOW_DAYS = 2;

type Joined<T> = T | T[] | null;
const one = <T,>(value: Joined<T>): T | null => (Array.isArray(value) ? (value[0] ?? null) : value);

export type StandInOutcome = { used: boolean; title?: string; reason?: string };

// Fills an unwritten post with a stand-in that needs no AI model (an evergreen
// library post, or a reading list from the brand's research). It never
// overwrites written or approved work, the owner still has to approve it, and
// the originally planned topic goes back to the ideas list. With `force`, the
// owner asked for it explicitly, so the "slot is near" check is skipped.
export async function tryStandIn(contentId: string, ownerId: string, opts: { force?: boolean } = {}): Promise<StandInOutcome> {
  const admin = createAdminClient();
  const { data: item } = await admin
    .from("content_items")
    .select("id, brand_id, title, format, language, status, proposed_date, idea_id, script, content_pillars(name)")
    .eq("id", contentId)
    .maybeSingle();
  if (!item) return { used: false, reason: "Content not found." };
  if (["approved", "published", "ready_for_approval"].includes(item.status)) return { used: false, reason: "This post is already written." };
  if (item.script && String(item.script).trim().length > 0) return { used: false, reason: "This post already has a draft; edit it or use Recreate." };

  const due = item.proposed_date ? new Date(`${item.proposed_date}T00:00:00Z`).getTime() : null;
  if (!opts.force) {
    if (due === null) return { used: false, reason: "No date is set for this post." };
    if (due - Date.now() > SLOT_WINDOW_DAYS * 86_400_000) return { used: false, reason: "The slot is not close yet." };
  }

  const pillarName = one(item.content_pillars as Joined<{ name: string }>)?.name ?? "General";
  const [{ data: titles }, { data: research }] = await Promise.all([
    admin.from("content_items").select("title").eq("brand_id", item.brand_id).limit(2000),
    admin
      .from("research_items")
      .select("title, url, summary")
      .eq("brand_id", item.brand_id)
      .eq("dismissed", false)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(5),
  ]);
  const dateLabel = new Date(due ?? Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const links = (research ?? []) as { title: string; url: string; summary: string | null }[];
  const pick = standIn({
    pillarName,
    format: item.format,
    language: item.language,
    usedTitles: (titles ?? []).map((t) => String(t.title)),
    research: links,
    dateLabel,
  });
  if (!pick) return { used: false, reason: "No unused evergreen post fits this slot." };

  const plannedTitle = item.title;
  const sources = pick.kind === "roundup" ? links.map((l) => ({ title: l.title, url: l.url, date: null })) : [];
  const { error } = await admin
    .from("content_items")
    .update({
      title: pick.title,
      hook: pick.draft.hook,
      script: pick.draft.script,
      caption: pick.draft.caption,
      hashtags: pick.draft.hashtags,
      sources,
      status: "ready_for_approval",
      quality_score: pick.lintScore,
      quality_blocked: false,
      quality_summary: pick.note,
      rejection_reason: null,
      idea_id: null,
    })
    .eq("id", contentId);
  if (error) return { used: false, reason: error.message };

  const [{ data: lastVersion }, { data: lastReview }] = await Promise.all([
    admin.from("content_versions").select("version").eq("content_id", contentId).order("version", { ascending: false }).limit(1),
    admin.from("content_reviews").select("attempt").eq("content_id", contentId).order("attempt", { ascending: false }).limit(1),
  ]);
  await admin.from("content_versions").insert({
    content_id: contentId,
    brand_id: item.brand_id,
    version: (lastVersion?.[0]?.version ?? 0) + 1,
    title: pick.title,
    hook: pick.draft.hook,
    script: pick.draft.script,
    caption: pick.draft.caption,
    author: "agent",
    note: pick.kind === "library" ? "Stand-in from the evergreen library (no AI used)" : "Stand-in reading list (no AI used)",
  });
  await admin.from("content_reviews").insert({
    content_id: contentId,
    brand_id: item.brand_id,
    attempt: (lastReview?.[0]?.attempt ?? 0) + 1,
    reviewer: "linter",
    model: "rules",
    score: pick.lintScore,
    breakdown: {},
    issues: [],
    blocking: false,
  });

  // The planned topic is not lost: it returns to the ideas list for later.
  if (item.idea_id) await admin.from("ideas").update({ status: "shortlisted" }).eq("id", item.idea_id).eq("status", "used");

  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "approval",
    title: `Stand-in ready for approval: ${pick.title}`,
    body: `No AI model was available, so a ${pick.kind === "library" ? "post from the evergreen library" : "reading list from your research"} was prepared instead of “${plannedTitle}”${item.idea_id ? ", which went back to your ideas" : ""}. Review and approve, or use Recreate once AI is back.`.slice(0, 500),
    link: `/content/${contentId}`,
  });

  // Voice (and then video) need no language model, so the pipeline continues.
  if (voiceAvailable()) {
    try {
      await generateVoiceover(contentId, ownerId);
    } catch {
      // Best effort: a voice failure does not undo the stand-in.
    }
  }
  return { used: true, title: pick.title };
}
