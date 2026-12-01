import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { runAgent } from "@/lib/ai/gateway";
import { isRetryable, produceContent, type Brief, type CampaignBrief, type MediaItem } from "./produce";
import { learn, type PastPost, type PastReview } from "./lessons";
import { resultsBriefFor } from "@/lib/social/results";
import { loadPlaybook } from "./playbook-load";
import { matchMedia } from "./media-match";
import { parseIdentity, voiceBrief } from "@/lib/brand-kit/identity";
import { narratorGender } from "@/lib/media/builtin-voices";
import { categoryFor } from "./templates";
import { askOwnerForDetails } from "./owner-questions";
import { parsePersonalQuestionsMode, PERSONAL_QUESTIONS_ACTION } from "./owner-questions-core";
import { seriesOf } from "./series";

export type ProductionOutcome = { ok: boolean; message: string; retryable?: boolean };

// Everything the writer is told about one post: the brief (topic, format,
// campaign, sources, the brand's own examples, playbook, voice) and what was
// used to make it. Shared by the app's own writer and by writing batches
// (a free chat app, or the local model on the worker), so every writer gets
// the same brief.
export async function loadBrief(admin: ReturnType<typeof createAdminClient>, contentId: string) {
  const { data: item } = await admin
    .from("content_items")
    .select("id, brand_id, title, format, language, status, idea_id, pillar_id, campaign_id, revision_note, sources, content_pillars(name), ideas(angle, source_url, research_items(title, url, published_at))")
    .eq("id", contentId)
    .single();
  if (!item) return null;
  const one = <T,>(value: T | T[] | null): T | null => (Array.isArray(value) ? (value[0] ?? null) : value);

  // The campaign's brief, and the Brand Brain media attached to it.
  let campaign: CampaignBrief | null = null;
  let media: MediaItem[] = [];
  if (item.campaign_id) {
    const { data: c } = await admin
      .from("campaigns")
      .select("name, brief, objective, audience, key_points, examples, avoid_notes, call_to_action")
      .eq("id", item.campaign_id)
      .maybeSingle();
    const row = c as Record<string, string | null> | null;
    campaign = row
      ? {
          name: row.name ?? "Campaign",
          brief: row.brief,
          objective: row.objective,
          audience: row.audience,
          keyPoints: row.key_points,
          examples: row.examples,
          avoidNotes: row.avoid_notes,
          callToAction: row.call_to_action,
        }
      : null;
    const { data: rows } = await admin
      .from("campaign_assets")
      .select("media_assets(id, kind, title, description, tags)")
      .eq("campaign_id", item.campaign_id);
    media = (rows ?? [])
      .map((r) => one(r.media_assets as unknown as MediaItem | MediaItem[] | null))
      .filter((m): m is MediaItem => m !== null)
      .map((m) => ({ id: m.id, kind: m.kind, title: m.title, description: m.description ?? null, tags: m.tags ?? [] }));
  }
  const idea = one(item.ideas as unknown) as { angle: string | null; source_url: string | null; research_items: unknown } | null;
  // The owner's own photos and clips chosen for this post (New post): offered
  // first, and kept on the post whatever the writer picks.
  const { data: ownRows } = await admin.from("content_assets").select("asset_id, media_assets!inner(id, kind, title, description, tags)").eq("content_id", contentId).eq("role", "own").order("sort_order");
  const ownMedia = ((ownRows ?? []) as { media_assets: unknown }[])
    .map((r) => one(r.media_assets as MediaItem | MediaItem[] | null))
    .filter((m): m is MediaItem => m !== null && (m.kind === "image" || m.kind === "video"))
    .map((m) => ({ id: m.id, kind: m.kind, title: m.title, description: m.description ?? null, tags: m.tags ?? [] }));
  if (ownMedia.length > 0) media = [...ownMedia, ...media.filter((m) => !ownMedia.some((o) => o.id === m.id))];
  // With no campaign media, the writer is offered the pieces of the brand's own
  // library that fit this post, found by their tags and descriptions. It may
  // use them or not; only ids it was offered can be attached.
  if (media.length === 0) {
    const [{ data: library }, { data: kitAssets }] = await Promise.all([
      admin.from("media_assets").select("id, kind, title, description, tags").eq("brand_id", item.brand_id).in("kind", ["image", "video"]).order("created_at", { ascending: false }).limit(300),
      admin.from("brand_kits").select("logo_asset_id, watermark_asset_id, cover_asset_id, avatar_asset_id").eq("brand_id", item.brand_id).maybeSingle(),
    ]);
    const refs = ((library ?? []) as { id: string; kind: string; title: string; description: string | null; tags: string[] | null }[]).map((m) => ({ id: m.id, kind: m.kind, title: m.title ?? "", description: m.description ?? null, tags: m.tags ?? [] }));
    const marks = (kitAssets ?? {}) as Record<string, string | null>;
    const pillarForMatch = (one(item.content_pillars as unknown) as { name: string } | null)?.name ?? "";
    const picked = matchMedia(
      { title: item.title, hook: idea?.angle ?? "", hashtags: [], category: categoryFor(pillarForMatch) },
      refs,
      { max: 8, exclude: [marks.logo_asset_id, marks.watermark_asset_id, marks.cover_asset_id, marks.avatar_asset_id] },
    );
    media = picked.map((id) => refs.find((r) => r.id === id)!).map((m) => ({ id: m.id, kind: m.kind, title: m.title, description: m.description, tags: m.tags }));
  }
  const research = one((idea?.research_items ?? null) as unknown) as { title: string; url: string; published_at: string | null } | null;
  const sources = [
    ...((item.sources ?? []) as { title: string; url: string; date: string | null }[]),
    ...(research ? [{ title: research.title, url: research.url, date: research.published_at?.slice(0, 10) ?? null }] : []),
  ];
  // What this brand's own history teaches the next draft: its best approved
  // posts as style references, plus recurring review problems and the owner's
  // rejection reasons as lessons to avoid. No AI involved.
  const [{ data: approved }, { data: pastReviews }, { data: rejected }] = await Promise.all([
    admin
      .from("content_items")
      .select("script, quality_score, approved_at")
      .eq("brand_id", item.brand_id)
      .in("status", ["approved", "published"])
      .neq("script", "")
      .order("approved_at", { ascending: false })
      .limit(12),
    admin.from("content_reviews").select("reviewer, issues").eq("brand_id", item.brand_id).neq("reviewer", "hook_contest").order("created_at", { ascending: false }).limit(80),
    admin
      .from("content_items")
      .select("rejection_reason")
      .eq("brand_id", item.brand_id)
      .eq("status", "rejected")
      .not("rejection_reason", "is", null)
      .order("updated_at", { ascending: false })
      .limit(8),
  ]);
  const history = learn({
    approved: (approved ?? []) as PastPost[],
    reviews: (pastReviews ?? []) as PastReview[],
    rejections: (rejected ?? []).map((r) => r.rejection_reason as string | null),
  });
  const styleExamples = history.styleExamples;
  // The brand's own hook formulas, structures and examples (Writing playbook).
  const playbook = await loadPlaybook(admin, item.brand_id);
  // The brand's voice rules from the Brand Kit (the column arrives with 0028).
  const { data: kitIdentity } = await admin.from("brand_kits").select("identity").eq("brand_id", item.brand_id).maybeSingle();
  const identity = parseIdentity((kitIdentity as { identity?: unknown } | null)?.identity);

  // Whether this brand's posts may ask the owner about their own life (Settings).
  const { data: modeRow } = await admin.from("audit_logs").select("details").eq("brand_id", item.brand_id).eq("action", PERSONAL_QUESTIONS_ACTION).order("id", { ascending: false }).limit(1);
  // A post asks the owner at most once: after its questions were answered or
  // skipped, it is written with what is known and never asks again.
  const { readOwnerQuestions } = await import("./owner-questions");
  const askedBefore = (await readOwnerQuestions(admin, item.brand_id, contentId))?.answered === true;
  const personalQuestions = askedBefore ? "never" : parsePersonalQuestionsMode((modeRow?.[0] as { details?: unknown } | undefined)?.details ?? null);

  const brief: Brief = {
    personalQuestions,
    title: item.title,
    pillar: (one(item.content_pillars as unknown) as { name: string } | null)?.name ?? "General",
    format: item.format.replace("_", " "),
    language: item.language,
    angle: idea?.angle ?? null,
    sources,
    campaign,
    media,
    styleExamples,
    lessons: history.lessons,
    results: await resultsBriefFor(admin, item.brand_id),
    playbook,
    brandVoice: voiceBrief(identity) || undefined,
    avoidWords: [...identity.avoidWords, ...identity.wordSwaps.map((w) => w.from)],
    narrator: narratorGender(identity, item.language),
    revisionNote: (item as { revision_note?: string | null }).revision_note ?? null,
  };
  const knowledgeFocus = [item.title, idea?.angle, brief.pillar, campaign?.name, campaign?.keyPoints].filter(Boolean).join(" \n ").slice(0, 2000);
  return { item, brief, media, sources, personalQuestions, knowledgeFocus };
}

// Runs the write-review-revise loop for one content item and stores every
// draft and review. Agents can never approve: the best outcome is "ready
// for the owner's approval".
export async function produceForItem(contentId: string, ownerId: string, opts: { deadline?: number } = {}): Promise<ProductionOutcome> {
  const admin = createAdminClient();
  const loaded = await loadBrief(admin, contentId);
  if (!loaded) return { ok: false, message: "Content not found." };
  const { item, brief, media, sources, personalQuestions, knowledgeFocus } = loaded;
  if (item.status === "approved" || item.status === "published") {
    return { ok: false, message: "Approved or published content is not regenerated. Send it back for changes first." };
  }

  const previousStatus = item.status;
  await admin.from("content_items").update({ status: "in_review" }).eq("id", contentId);
  const { data: last } = await admin.from("content_versions").select("version").eq("content_id", contentId).order("version", { ascending: false }).limit(1);
  let version = last?.[0]?.version ?? 0;
  const { data: lastReview } = await admin.from("content_reviews").select("attempt").eq("content_id", contentId).order("attempt", { ascending: false }).limit(1);
  const attemptOffset = lastReview?.[0]?.attempt ?? 0;

  const result = await produceContent(brief, (request) => runAgent({ brandId: item.brand_id, ownerId, knowledgeFocus, ...request }), { deadline: opts.deadline });

  if (result.drafts.length > 0) {
    await admin.from("content_versions").insert(
      result.drafts.map((draft, index) => ({
        content_id: contentId,
        brand_id: item.brand_id,
        version: (version += 1),
        title: item.title,
        hook: draft.hook,
        script: draft.script,
        caption: draft.caption,
        author: "agent",
        note: `AI draft, attempt ${index + 1}`,
      })),
    );
  }
  if (result.reviews.length > 0) {
    await admin.from("content_reviews").insert(
      result.reviews.map((review) => ({
        content_id: contentId,
        brand_id: item.brand_id,
        attempt: attemptOffset + review.attempt,
        reviewer: review.reviewer,
        model: review.model,
        score: review.score,
        breakdown: review.breakdown,
        issues: review.issues,
        blocking: review.blocking,
      })),
    );
  }

  if (!result.ok) {
    // An agent could not run: no verdict is recorded and nothing is
    // presented as reviewed.
    await admin.from("content_items").update({ status: previousStatus === "in_review" ? "draft" : previousStatus }).eq("id", contentId);
    return {
      ok: false,
      message: `Stopped at ${result.stage.replace("_", " ")}: ${result.detail}`,
      retryable: isRetryable(result.detail),
    };
  }

  // Record which library media the writer used, keeping only ids that were offered.
  const offered = new Set(media.map((m) => m.id));
  const used = [...new Set(result.draft.mediaIds)].filter((id) => offered.has(id));
  // Only the writer's own earlier picks are replaced: the owner's photos and
  // clips ("own"), reference pictures and footage stay.
  await admin.from("content_assets").delete().eq("content_id", contentId).is("role", null);
  const kept = new Set<string>();
  const { data: others } = await admin.from("content_assets").select("asset_id").eq("content_id", contentId).not("role", "is", null);
  for (const r of (others ?? []) as { asset_id: string }[]) kept.add(r.asset_id);
  const fresh = used.filter((assetId) => !kept.has(assetId));
  if (fresh.length > 0) {
    await admin.from("content_assets").insert(fresh.map((assetId, index) => ({ content_id: contentId, asset_id: assetId, sort_order: 50 + index })));
  }

  // A post waiting for the owner's own details is not a failure: it waits
  // among the posts that need them, with its questions.
  const status = result.outcome === "eligible" ? "ready_for_approval" : result.outcome === "revise" || result.outcome === "needs_owner" ? "needs_revision" : "rejected";
  const values: Record<string, unknown> = {
    status,
    hook: result.draft.hook,
    script: result.draft.script,
    caption: result.draft.caption,
    hashtags: result.draft.hashtags,
    sources,
    quality_score: result.score,
    quality_blocked: result.blocking,
    quality_summary: result.summary,
    review_attempts: attemptOffset + result.attempts,
    rejection_reason: status === "rejected" ? "Did not pass quality review after three attempts." : null,
    // Recorded so the owner can always tell how a post was produced.
    written_by: "ai",
  };
  // A personal topic written as a general guide gets the writer's new title.
  const newTitle = result.draft.title?.trim();
  // A series episode keeps its title: its name and number are the series.
  if (newTitle && newTitle !== item.title && !seriesOf(item.title)) values.title = newTitle.slice(0, 200);
  let { error } = await admin.from("content_items").update(values).eq("id", contentId);
  // The written_by column needs migration 0022; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /written_by/.test(error.message))) {
    delete values.written_by;
    ({ error } = await admin.from("content_items").update(values).eq("id", contentId));
  }
  if (error) return { ok: false, message: error.message };

  if (status === "ready_for_approval") {
    await admin.from("content_items").update({ revision_note: null }).eq("id", contentId);
    // Voice, video and slide images are made once the script is approved
    // (step 2), never before. Any made for earlier words no longer match.
    await admin.from("content_items").update({ render_status: "none", render_error: null, voiceover_asset_id: null, voice_seconds: null, scene_plan: null, video_asset_id: null, slides_status: "none", slide_asset_ids: [] }).eq("id", contentId).neq("status", "approved");
    const title = (values.title as string | undefined) ?? item.title;
    // A post that came out as the same post as another one (in any campaign),
    // in other words, is rewritten once with a clearly different angle.
    const { newAngleNeeded } = await import("./repeats-server");
    const sameAs = await newAngleNeeded(admin, item.brand_id, contentId, title).catch(() => null);
    const { finishAmend, pendingAmend } = await import("./amend");
    if (sameAs) {
      await admin.from("content_items").update({ status: "needs_revision", revision_note: `This post repeats another one: “${sameAs.slice(0, 160)}”. Rewrite it with a clearly different angle, point or story, and a different title, so the two never feel like the same post.` }).eq("id", contentId);
      const { enqueue } = await import("./queue");
      await enqueue(admin, item.brand_id, [contentId]);
    } else if (await pendingAmend(admin, contentId)) {
      // A change asked for at Ready to schedule: the script was approved
      // already, so the changed post is approved again by itself, its video
      // is remade, and it comes back to Ready to schedule to be watched.
      const { error: reapproveError } = await admin.from("content_items").update({ status: "approved" }).eq("id", contentId).eq("status", "ready_for_approval");
      await finishAmend(admin, item.brand_id, contentId);
      if (reapproveError) {
        // The database did not accept the approval (its one-time update,
        // migration 0034, is not run yet): the changed post waits under
        // Approve posts instead.
        await admin.from("notifications").insert({
          brand_id: item.brand_id,
          type: "approval",
          title: `Changed as you asked: ${title}`,
          body: `Scored ${result.score}/100. Approve it again (Needs me → Approve posts); its new video is then made.`,
          link: `/content/${contentId}`,
        });
      } else {
        const { startBuildOnApproval } = await import("@/lib/media/build-on-approval");
        await startBuildOnApproval([contentId]).catch(() => 0);
        await admin.from("notifications").insert({
          brand_id: item.brand_id,
          type: "approval",
          title: `Changed as you asked: ${title}`,
          body: `Scored ${result.score}/100. Its new video is being made; it appears under Ready to schedule.`,
          link: `/content/${contentId}`,
        });
      }
    } else {
      await admin.from("notifications").insert({
        brand_id: item.brand_id,
        type: "approval",
        title: `Ready for approval: ${title}`,
        body: `Scored ${result.score}/100.`,
        link: `/content/${contentId}`,
      });
    }
  }
  // A post that failed because it needs the owner's own experience asks the
  // owner short questions instead; the answers become personal knowledge and
  // the post is rewritten with them.
  let asked = 0;
  // Only a post that stopped because it needs the owner's own story asks
  // them; a post that merely scored low goes to "Fix and approve" instead.
  if (result.outcome === "needs_owner" && personalQuestions !== "never") {
    try {
      const lastAttempt = Math.max(0, ...result.reviews.map((r) => r.attempt));
      const issues = result.reviews.filter((r) => r.attempt === lastAttempt && r.reviewer !== "hook_contest").flatMap((r) => r.issues);
      const questions = await askOwnerForDetails(
        admin,
        { id: contentId, brand_id: item.brand_id, title: item.title, hook: result.draft.hook, script: result.draft.script },
        issues,
        async (input) => {
          const reply = await runAgent({ brandId: item.brand_id, ownerId, agentKey: "scriptwriter", task: "owner_questions", input, maxTokens: 600, budgetMs: 60_000, effort: "low", knowledgeFocus });
          return reply.ok ? reply.text : null;
        },
      );
      asked = questions?.questions.length ?? 0;
      // Checked against Personal knowledge (and suggested answers drafted)
      // straight away: the owner never sees a question their saved facts
      // already answer. If this run is out of time, the worker does it next,
      // and Needs me holds the questions back until then.
      if (questions && !questions.answered && !questions.suggestedAt && (opts.deadline === undefined || Date.now() + 40_000 < opts.deadline)) {
        const { suggestNow } = await import("./owner-questions");
        await suggestNow(admin, { id: contentId, brand_id: item.brand_id, title: item.title, hook: result.draft.hook, script: result.draft.script }, ownerId, questions).catch(() => undefined);
      }
    } catch (error) {
      console.error(`owner questions for ${contentId}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return {
    ok: true,
    message:
      asked > 0
        ? `It needs your own experience: answer ${asked} short question${asked === 1 ? "" : "s"} on the post's page and it is rewritten with your answers.`
        : status === "ready_for_approval"
        ? `Ready for your approval. Score ${result.score}/100 after ${result.attempts} attempt${result.attempts === 1 ? "" : "s"}.`
        : result.outcome === "needs_owner"
          ? "It needs your own details before it can be finished. Open the post to add them."
          : status === "needs_revision"
          ? `Scored ${result.score}/100 after three attempts, below the 85 needed. It needs your edits.`
          : `Rejected by quality review (score ${result.score}/100${result.blocking ? ", with a blocking issue" : ""}).`,
  };
}
