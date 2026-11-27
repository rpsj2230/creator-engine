import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { standIn } from "./fallback";
import type { BankedPost } from "./evergreen";
import { loadPlaybook } from "./playbook-load";
import { attachMatchingMedia } from "./media-attach";
import { categoryFor } from "./templates";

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
    .select("id, brand_id, pillar_id, title, format, language, status, proposed_date, idea_id, script, content_pillars(name)")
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
  const [{ data: titles }, { data: research }, { data: banked }] = await Promise.all([
    admin.from("content_items").select("title").eq("brand_id", item.brand_id).limit(2000),
    admin
      .from("research_items")
      .select("title, url, summary")
      .eq("brand_id", item.brand_id)
      .eq("dismissed", false)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(5),
    // The brand's own unused evergreen posts. Before migration 0022 the table
    // does not exist, the query errors, and the bank is simply empty.
    admin
      .from("evergreen_posts")
      .select("id, pillar_id, format, language, title, hook, script, caption, hashtags")
      .eq("brand_id", item.brand_id)
      .is("used_content_id", null)
      .order("created_at", { ascending: true })
      .limit(200),
  ]);
  // The library as the brand has it: edited posts, minus any switched off.
  const playbook = await loadPlaybook(admin, item.brand_id);
  const dateLabel = new Date(due ?? Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const links = (research ?? []) as { title: string; url: string; summary: string | null }[];
  const pick = standIn({
    pillarName,
    format: item.format,
    language: item.language,
    usedTitles: (titles ?? []).map((t) => String(t.title)),
    research: links,
    dateLabel,
    bank: (banked ?? []) as BankedPost[],
    pillarId: (item.pillar_id as string | null) ?? null,
    library: playbook.library,
  });
  if (!pick) return { used: false, reason: "No unused evergreen post fits this slot." };

  const plannedTitle = item.title;
  const sources = pick.kind === "roundup" ? links.map((l) => ({ title: l.title, url: l.url, date: null })) : [];
  const values: Record<string, unknown> = {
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
    // Recorded so the owner can always see this post was not written by AI today.
    written_by: pick.kind === "library" ? "library" : "reading_list",
  };
  // The planned post had no pillar (a placeholder): the evergreen post's own, else one from its words.
  if (!item.pillar_id) {
    const { withPillar } = await import("./pillar-fill");
    const bankPillar = (pick as { pillarId?: string | null }).pillarId ?? null;
    values.pillar_id = bankPillar ?? (await withPillar(admin, { brand_id: item.brand_id as string, pillar_id: null as string | null, title: pick.title, hook: pick.draft.hook, caption: pick.draft.caption, hashtags: pick.draft.hashtags })).pillar_id ?? null;
  }
  let { error } = await admin.from("content_items").update(values).eq("id", contentId);
  // The written_by column needs migration 0022; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /written_by/.test(error.message))) {
    delete values.written_by;
    ({ error } = await admin.from("content_items").update(values).eq("id", contentId));
  }
  if (error) return { used: false, reason: error.message };
  if (pick.bankId) {
    await admin.from("evergreen_posts").update({ used_content_id: contentId, used_at: new Date().toISOString() }).eq("id", pick.bankId);
  }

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
    note: pick.bankId
      ? "Stand-in from your evergreen bank (no AI used today)"
      : pick.kind === "library"
        ? "Stand-in from the built-in evergreen library (no AI used)"
        : "Stand-in reading list (no AI used)",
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
    body: `No AI model was available, so a ${pick.bankId ? "post from your evergreen bank" : pick.kind === "library" ? "post from the built-in evergreen library" : "reading list from your research"} was prepared instead of “${plannedTitle}”${item.idea_id ? ", which went back to your ideas" : ""}. Review and approve, or use Recreate once AI is back.`.slice(0, 500),
    link: `/content/${contentId}`,
  });

  // No writer chose visuals for this post, so the owner's own media that fits
  // its words is attached (a reading list has none).
  if (pick.kind === "library") {
    await attachMatchingMedia(admin, {
      contentId,
      brandId: item.brand_id,
      post: { title: pick.title, hook: pick.draft.hook, script: pick.draft.script, hashtags: pick.draft.hashtags, category: categoryFor(pillarName) },
    });
  }

  // Voice, video and slide images are made once the owner approves it.
  return { used: true, title: pick.title };
}
