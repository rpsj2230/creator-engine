import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBrandContext } from "@/lib/ai/context";
import { compactContext } from "@/lib/ai/compact";
import { parseIdentity, voiceBrief } from "@/lib/brand-kit/identity";
import { narratorGender } from "@/lib/media/builtin-voices";
import { agreeWithNarrator } from "@/lib/media/hindi-gender";
import { lintDraft } from "./lint";
import { loadPlaybook } from "./playbook-load";
import { exemplarsFor, exemplarText, normalizeFormat, scaffoldText } from "./templates";
import { personalDetailsRule } from "./owner-questions-core";
import { seriesOf } from "./series";
import {
  BATCH_CLAIM_ACTION,
  batchGuide,
  CLAIM_HOURS,
  importStatus,
  parseAnswers,
  parseWritingMode,
  partBody,
  postBrief,
  postCode,
  splitParts,
  WRITING_MODE_ACTION,
  type BatchPost,
  type WritingMode,
  rejectedNote,
} from "./batch-core";

export async function readWritingMode(db: SupabaseClient, brandId: string): Promise<WritingMode> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", WRITING_MODE_ACTION).order("id", { ascending: false }).limit(1);
  return parseWritingMode((data?.[0] as { details?: unknown } | undefined)?.details ?? null);
}

// Posts copied into a chat app in the last CLAIM_HOURS (the owner is writing them).
export async function claimedIds(db: SupabaseClient, brandId: string): Promise<Set<string>> {
  const since = new Date(Date.now() - CLAIM_HOURS * 3_600_000).toISOString();
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", BATCH_CLAIM_ACTION).gte("created_at", since).limit(500);
  const ids = new Set<string>();
  for (const r of (data ?? []) as { details: { ids?: unknown } | null }[]) for (const id of Array.isArray(r.details?.ids) ? r.details.ids : []) ids.add(String(id));
  return ids;
}

// Whether this post's writing (or rewrite) waits for the owner's ChatGPT
// instead of the app's AI: its campaign is written in a chat app, the brand
// writes in batches, or it was copied into a chat. The prompt link, if so.
export async function chatGptRewrite(db: SupabaseClient, brandId: string, postId: string): Promise<string | null> {
  const { holdForBatch } = await import("./batch-core");
  const { readCampaignWriting } = await import("@/lib/campaigns/writing");
  const [{ data: post }, mode, claimed, chat] = await Promise.all([
    db.from("content_items").select("campaign_id, proposed_date").eq("id", postId).maybeSingle(),
    readWritingMode(db, brandId),
    claimedIds(db, brandId),
    readCampaignWriting(db, brandId),
  ]);
  if (!post) return null;
  const chatCampaign = Boolean(post.campaign_id && chat.get(post.campaign_id as string) === "chat");
  const today = new Date().toISOString().slice(0, 10);
  return holdForBatch(chatCampaign ? { ...mode, mode: "batch" } : mode, (post.proposed_date as string | null) ?? null, today, claimed.has(postId)) ? `/content/batch?post=${postId}&again=1` : null;
}

export async function claimPosts(db: SupabaseClient, brandId: string, actorId: string | null, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.from("audit_logs").insert({ brand_id: brandId, actor_id: actorId, actor_type: actorId ? "user" : "system", action: BATCH_CLAIM_ACTION, entity_type: "brand", entity_id: brandId, details: { ids } });
}

type Row = {
  id: string;
  title: string;
  format: string;
  language: string;
  status: string;
  script: string | null;
  proposed_date: string | null;
  revision_note: string | null;
  rejection_reason?: string | null;
  quality_summary?: string | null;
  sources: { title: string; url: string; date: string | null }[] | null;
  campaign_id: string | null;
  content_pillars: { name: string } | { name: string }[] | null;
  ideas: { angle: string | null; research_items: { title: string; url: string; published_at: string | null } | { title: string; url: string; published_at: string | null }[] | null } | { angle: string | null; research_items: unknown }[] | null;
};
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

// Posts with no words yet (planned, not written), soonest first.
export async function postsToWrite(
  db: SupabaseClient,
  brand: { id: string },
  range: { from: string; to: string; undated: boolean },
  opts: { limit?: number; formats?: string[]; languages?: string[]; except?: Set<string>; again?: boolean; fix?: string[] } = {},
): Promise<BatchPost[]> {
  // "again": also posts that have a script but are not approved yet, to get
  // their script once more (the new one replaces it; the old one stays as a version).
  // "fix": these rejected posts, to be improved with their rejection reason
  // and the reviewers' points (Rejected posts → Fix with ChatGPT).
  const statuses = opts.fix ? ["rejected"] : opts.again ? ["draft", "ready_for_approval", "needs_revision"] : ["draft"];
  const select = "id, title, format, language, status, script, proposed_date, revision_note, rejection_reason, quality_summary, sources, campaign_id, content_pillars(name), ideas(angle, research_items(title, url, published_at))";
  const [datedR, undatedR] = await Promise.all([
    db.from("content_items").select(select).eq("brand_id", brand.id).in("status", statuses).gte("proposed_date", range.from).lte("proposed_date", range.to).order("proposed_date").limit(500),
    range.undated ? db.from("content_items").select(select).eq("brand_id", brand.id).in("status", statuses).is("proposed_date", null).order("created_at").limit(200) : Promise.resolve({ data: [] }),
  ]);
  const rows = [...((datedR.data ?? []) as unknown as Row[]), ...((undatedR.data ?? []) as unknown as Row[])]
    .filter((r) => (opts.fix ? opts.fix.includes(r.id) : opts.again || !(r.script ?? "").trim()))
    .filter((r) => !opts.except?.has(r.id))
    .filter((r) => !opts.formats || opts.formats.includes(r.format))
    .filter((r) => !opts.languages || opts.languages.includes(r.language))
    .slice(0, opts.limit ?? 500);
  if (rows.length === 0) return [];
  const campaignIds = [...new Set(rows.map((r) => r.campaign_id).filter((x): x is string => Boolean(x)))];
  const [{ data: campaigns }, { data: kit }] = await Promise.all([
    campaignIds.length ? db.from("campaigns").select("id, name, objective, audience, brief, key_points, examples, avoid_notes, call_to_action").in("id", campaignIds) : Promise.resolve({ data: [] }),
    db.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle(),
  ]);
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const byCampaign = new Map(((campaigns ?? []) as Record<string, string | null>[]).map((c) => [c.id as string, c]));
  return rows.map((r) => {
    const idea = one(r.ideas as never) as { angle: string | null; research_items: unknown } | null;
    const research = one(idea?.research_items as never) as { title: string; url: string; published_at: string | null } | null;
    const c = r.campaign_id ? byCampaign.get(r.campaign_id) : undefined;
    return {
      id: r.id,
      code: postCode(r.id),
      title: r.title,
      format: r.format,
      language: r.language,
      date: r.proposed_date,
      pillar: (one(r.content_pillars) as { name: string } | null)?.name ?? "General",
      angle: idea?.angle ?? null,
      sources: [...(r.sources ?? []), ...(research ? [{ title: research.title, url: research.url, date: research.published_at?.slice(0, 10) ?? null }] : [])],
      campaign: c ? { name: String(c.name ?? "Campaign"), objective: c.objective, audience: c.audience, brief: c.brief, keyPoints: c.key_points, examples: c.examples, avoid: c.avoid_notes, callToAction: c.call_to_action } : null,
      narrator: narratorGender(identity, r.language),
      note: opts.fix ? [r.revision_note ? `The owner's comment: ${r.revision_note}` : "", rejectedNote(r.rejection_reason, r.quality_summary)].filter(Boolean).join(" ") : r.revision_note,
      // Sent back with a note (or rejected, to fix): ChatGPT revises the words it has now.
      current: (opts.fix || r.revision_note) && (r.script ?? "").trim() ? r.script : null,
    };
  });
}

// The rules every post follows: the brand memory (short form), voice,
// structures for the formats in the batch, two style references.
export async function guideFor(db: SupabaseClient, brand: { id: string; name: string }, posts: BatchPost[], opts: { knowledge: boolean; maxContext?: number }): Promise<string> {
  const focus = posts.map((p) => p.title).join(" \n ").slice(0, 2000);
  const resultsP = import("@/lib/social/results").then((m) => m.resultsBriefFor(db, brand.id)).catch(() => "");
  const [context, playbook, { data: kit }, { data: approved }, results] = await Promise.all([
    loadBrandContext(db, brand.id, opts.knowledge, focus),
    loadPlaybook(db, brand.id),
    db.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle(),
    db.from("content_items").select("script, hook, caption, hashtags").eq("brand_id", brand.id).in("status", ["approved", "published"]).eq("format", "short_video").gte("quality_score", 85).order("approved_at", { ascending: false }).limit(2),
    resultsP,
  ]);
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const formats = [...new Set(posts.map((p) => normalizeFormat(p.format.replace("_", " "))))];
  const own = ((approved ?? []) as { script: string; hook: string | null; caption: string | null; hashtags: string[] | null }[]).map((r) => `HOOK: ${r.hook ?? ""}\n\nSCRIPT:\n${r.script}\n\nCAPTION:\n${r.caption ?? ""}\n\nHASHTAGS: ${(r.hashtags ?? []).map((h) => `#${h}`).join(" ")}`);
  const examples = own.length > 0 ? own : exemplarsFor(posts[0]?.pillar ?? "General", "short_video", posts[0]?.language ?? "English", 2, playbook.examples).map(exemplarText);
  return batchGuide({
    brandName: brand.name,
    context: compactContext(context.text, opts.maxContext ?? 16_000),
    voice: voiceBrief(identity) || undefined,
    avoidWords: [...identity.avoidWords, ...identity.wordSwaps.map((w) => w.from)],
    structures: formats.map((f) => scaffoldText(f, f, playbook)),
    examples,
    // A batch cannot ask the owner questions: a post that would need their
    // own story is written as an honest general post.
    personalRule: personalDetailsRule("never"),
    results,
  });
}

export type BatchParts = { guide: string; parts: { posts: BatchPost[]; body: string }[]; today: string };

export async function batchParts(db: SupabaseClient, brand: { id: string; name: string }, posts: BatchPost[], today: string, opts: { size: number; knowledge: boolean }): Promise<BatchParts> {
  if (posts.length === 0) return { guide: "", parts: [], today };
  const guide = await guideFor(db, brand, posts, { knowledge: opts.knowledge });
  const groups = splitParts(posts, opts.size);
  return { guide, today, parts: groups.map((group, i) => ({ posts: group, body: partBody(group, today, i + 1, groups.length) })) };
}

// Single-post prompts for the open model on the video worker (small context).
export async function workerPrompts(db: SupabaseClient, brand: { id: string; name: string }, posts: BatchPost[], today: string): Promise<{ guide: string; posts: { code: string; format: string; prompt: string }[] }> {
  if (posts.length === 0) return { guide: "", posts: [] };
  const guide = await guideFor(db, brand, posts, { knowledge: true, maxContext: 6_000 });
  return {
    guide,
    posts: posts.map((p) => ({
      code: p.code,
      format: p.format,
      prompt: `${postBrief(p, today)}\n\nReply with ONLY a JSON object, no other words: {"id": "${p.code}", "hook": string, "script": string, "caption": string, "hashtags": string[], "visuals": string[], "title"?: string}. "visuals" are 6 to 8 stock-video search phrases (2 to 5 concrete words each, e.g. "singapore mrt train crowd") for what the script shows, in order. For a carousel, put each slide in "script" on its own line with a line containing only --- between slides.`,
    })),
  };
}

export type ImportResult = { written: { id: string; title: string; status: string; score: number }[]; skipped: string[] };

export const WRITER_NOTE = { chat: "Written with ChatGPT (copy and paste)", worker: "Written by the open model on the GitHub worker", session: "Written in the build session (Claude) from the post's brief" } as const;

// Reads pasted answers and saves each post it recognises: words checked and
// tidied by the rules, a version kept, ready for the owner's approval (or
// under Fix and approve when the rules found problems).
export async function importAnswers(db: SupabaseClient, brandId: string, text: string, by: keyof typeof WRITER_NOTE, opts: { again?: boolean; fix?: boolean; actorId?: string | null } = {}): Promise<ImportResult> {
  // Records are saved as the signed-in owner when there is one: the database
  // accepts records from a signed-in session only under their own name.
  const actor = opts.actorId ? { actor_id: opts.actorId, actor_type: "user" as const } : { actor_type: "system" as const };
  const answers = parseAnswers(text);
  const result: ImportResult = { written: [], skipped: [] };
  if (answers.length === 0) return result;
  const { data: rows } = await db.from("content_items").select("id, title, format, language, status, script, sources, idea_id, campaign_id, proposed_date, content_pillars(name)").eq("brand_id", brandId).in("status", opts.fix ? ["draft", "needs_revision", "ready_for_approval", "rejected"] : ["draft", "needs_revision", "ready_for_approval"]).limit(2000);
  // The owner's own photos and clips that fit each post are attached, as
  // the app's own writer does (matched by topic and tags, no AI); each is
  // used once in the video, stock footage and boards fill the other scenes.
  const [{ data: library }, { data: kitAssets }] = await Promise.all([
    db.from("media_assets").select("id, kind, title, description, tags").eq("brand_id", brandId).in("kind", ["image", "video"]).order("created_at", { ascending: false }).limit(300),
    db.from("brand_kits").select("logo_asset_id, watermark_asset_id, cover_asset_id, avatar_asset_id").eq("brand_id", brandId).maybeSingle(),
  ]);
  const refs = ((library ?? []) as { id: string; kind: string; title: string | null; description: string | null; tags: string[] | null }[]).map((m) => ({ id: m.id, kind: m.kind, title: m.title ?? "", description: m.description ?? null, tags: m.tags ?? [] }));
  const marks = (kitAssets ?? {}) as Record<string, string | null>;
  const { pickCampaignMedia } = await import("./media-match");
  const { categoryFor } = await import("./templates");
  type ImportRow = { id: string; title: string; format: string; language: string; status: string; script: string | null; sources: unknown[] | null; idea_id: string | null; campaign_id: string | null; proposed_date: string | null; content_pillars: { name: string } | { name: string }[] | null };
  // Media the owner attached to a campaign goes first in that campaign's posts.
  const answeredCodes = new Set(answers.map((a) => a.code));
  const campaignIds = [...new Set(((rows ?? []) as ImportRow[]).filter((r) => answeredCodes.has(postCode(r.id)) && r.campaign_id).map((r) => r.campaign_id as string))];
  const { data: pinned } = campaignIds.length
    ? await db.from("campaign_assets").select("campaign_id, media_assets(id, kind, title, description, tags)").in("campaign_id", campaignIds)
    : { data: [] };
  type PinnedMedia = { id: string; kind: string; title: string | null; description: string | null; tags: string[] | null };
  const campaignMedia = new Map<string, { id: string; kind: string; title: string; description: string | null; tags: string[] }[]>();
  for (const row of (pinned ?? []) as { campaign_id: string; media_assets: PinnedMedia | PinnedMedia[] | null }[]) {
    const m = Array.isArray(row.media_assets) ? row.media_assets[0] : row.media_assets;
    if (!m) continue;
    campaignMedia.set(row.campaign_id, [...(campaignMedia.get(row.campaign_id) ?? []), { id: m.id, kind: m.kind, title: m.title ?? "", description: m.description ?? null, tags: m.tags ?? [] }]);
  }
  const usage = new Map<string, number>();
  const byCode = new Map<string, ImportRow[]>();
  for (const r of (rows ?? []) as ImportRow[]) {
    const code = postCode(r.id);
    byCode.set(code, [...(byCode.get(code) ?? []), r]);
  }
  const { data: kit } = await db.from("brand_kits").select("identity").eq("brand_id", brandId).maybeSingle();
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const avoidWords = [...identity.avoidWords, ...identity.wordSwaps.map((w) => w.from)];
  let others: { id: string; title: string; status: string; proposed_date: string | null; campaign_id: string | null }[] | undefined;
  const { VISUAL_PHRASES_ACTION, CLAIMS_ACTION } = await import("./batch-core");
  const { acceptCoverLine, coverLineKey, COVER_LINE_ACTION } = await import("@/lib/media/cover-line");
  for (const { code, draft: raw, visuals, checks, cover, scenes, companion } of answers) {
    const matches = byCode.get(code) ?? [];
    if (matches.length !== 1) {
      result.skipped.push(`${code}: ${matches.length === 0 ? "no post waiting for words has this code (already written, or not in this brand)" : "two posts share this code"}`);
      continue;
    }
    const post = matches[0];
    // Only a post still without a script is written, unless the owner asked
    // to get the scripts again (then any post not yet approved).
    const rewritable = (opts.again && (post.status === "ready_for_approval" || post.status === "needs_revision" || post.status === "draft")) || (opts.fix && post.status === "rejected");
    if (!rewritable && (post.status !== "draft" || (post.script ?? "").trim())) {
      result.skipped.push(`${code}: “${post.title.slice(0, 50)}” already has words`);
      continue;
    }
    const narrator = narratorGender(identity, post.language);
    const draft = { ...raw, hook: agreeWithNarrator(raw.hook, narrator, post.language), script: agreeWithNarrator(raw.script, narrator, post.language) };
    const lint = lintDraft(draft, { format: normalizeFormat(post.format.replace("_", " ")), language: post.language, hasSources: (post.sources ?? []).length > 0 || Boolean(post.idea_id), avoidWords });
    const words = lint.fixed;
    const status = importStatus(lint.score, lint.blocking);
    // A series episode keeps its title: its name and number are the series.
    const title = words.title && words.title.length >= 4 && !seriesOf(post.title) ? words.title.slice(0, 200) : post.title;
    const issues = lint.issues.map((i) => i.message);
    const summary = `${WRITER_NOTE[by]}; checked by the rules only (no AI review): ${lint.score}/100.${issues.length ? ` Points: ${issues.slice(0, 6).join("; ")}` : ""}`.slice(0, 1500);
    // Only a post still without words is written (another writer may have been quicker).
    const { data: saved, error } = await db
      .from("content_items")
      .update({
        status,
        title,
        hook: words.hook,
        script: words.script,
        caption: words.caption,
        hashtags: words.hashtags,
        quality_score: lint.score,
        quality_blocked: lint.blocking,
        quality_summary: summary,
        written_by: "ai",
        revision_note: null,
        review_attempts: 1,
        // A rejected post fixed: not rejected any more; a date already past is cleared (it then waits on the reserve shelf, or gets a new date).
        ...(post.status === "rejected" ? { rejection_reason: null, ...(post.proposed_date && post.proposed_date < new Date().toISOString().slice(0, 10) ? { proposed_date: null } : {}) } : {}),
      })
      .eq("id", post.id)
      .eq("status", post.status)
      .select("id")
      .maybeSingle();
    if (error || !saved) {
      result.skipped.push(`${code}: ${error?.message ?? "it was written by another writer meanwhile"}`);
      continue;
    }
    const { data: last } = await db.from("content_versions").select("version").eq("content_id", post.id).order("version", { ascending: false }).limit(1);
    await db.from("content_versions").insert({ content_id: post.id, brand_id: brandId, version: (last?.[0]?.version ?? 0) + 1, title, hook: words.hook, script: words.script, caption: words.caption, author: "agent", note: WRITER_NOTE[by] });
    await db.from("content_reviews").insert({ content_id: post.id, brand_id: brandId, attempt: 1, reviewer: "linter", model: "rules", score: lint.score, breakdown: {}, issues, blocking: lint.blocking });
    const ownForCampaign = post.campaign_id ? (campaignMedia.get(post.campaign_id) ?? []) : [];
    if (refs.length > 0 || ownForCampaign.length > 0) {
      const pillar = (Array.isArray(post.content_pillars) ? post.content_pillars[0] : post.content_pillars)?.name ?? "";
      const picked = pickCampaignMedia({ title, hook: words.hook, script: words.script, hashtags: words.hashtags, category: categoryFor(pillar) }, ownForCampaign, refs, usage, { max: 3, exclude: [marks.logo_asset_id, marks.watermark_asset_id, marks.cover_asset_id, marks.avatar_asset_id] });
      if (picked.length > 0) {
        // The owner's own choices (and references) stay; only earlier automatic picks are replaced.
        await db.from("content_assets").delete().eq("content_id", post.id).is("role", null);
        const { data: others } = await db.from("content_assets").select("asset_id").eq("content_id", post.id);
        const kept = new Set(((others ?? []) as { asset_id: string }[]).map((r) => r.asset_id));
        const fresh = picked.filter((assetId) => !kept.has(assetId));
        if (fresh.length > 0) await db.from("content_assets").insert(fresh.map((assetId, index) => ({ content_id: post.id, asset_id: assetId, sort_order: 50 + index })));
      }
    }
    // Its place in the app's writing queue is no longer needed.
    await db.from("generation_jobs").update({ status: "done", last_error: WRITER_NOTE[by], updated_at: new Date().toISOString() }).eq("content_id", post.id).in("status", ["queued", "waiting", "failed"]);
    result.written.push({ id: post.id, title, status, score: lint.score });
    // The search phrases for its video's scenes (used instead of an AI plan).
    // The picture phrases and the scene plan written with the script: the video's
    // scenes are planned from them, with no AI request.
    if (visuals.length > 0 || scenes.length > 0) await db.from("audit_logs").insert({ brand_id: brandId, ...actor, action: VISUAL_PHRASES_ACTION, entity_type: "content_item", entity_id: post.id, details: { phrases: visuals, ...(scenes.length ? { scenes } : {}), by } });
    // A course episode's build-along companion written with the script in a
    // build session (steps, code, questions), checked like the app's own and
    // kept against this script (course-companion-core.ts).
    if (by === "session" && companion) {
      const { courseEpisodeOf } = await import("./series");
      const found = courseEpisodeOf(title);
      if (found) {
        const { COMPANION_ACTION, companionKey, parseCompanion } = await import("./course-companion-core");
        const parsed = parseCompanion(JSON.stringify(companion), companionKey(words.script), found.lesson.practice.kind === "build");
        if (parsed) await db.from("audit_logs").insert({ brand_id: brandId, ...actor, action: COMPANION_ACTION, entity_type: "content_item", entity_id: post.id, details: { ...parsed, model: WRITER_NOTE[by] } });
        else result.skipped.push(`${code}: its build-along companion did not pass the checks (the script was saved)`);
      }
    }
    // What to check before approving (always saved, so an old list never stays with a new script).
    await db.from("audit_logs").insert({ brand_id: brandId, ...actor, action: CLAIMS_ACTION, entity_type: "content_item", entity_id: post.id, details: { checks, by } });
    // The words for its cover, when they pass the same checks as the app's own
    // (the owner's own cover words, if any, still win).
    const coverLine = cover ? acceptCoverLine(cover, title) : null;
    if (coverLine) await db.from("audit_logs").insert({ brand_id: brandId, ...actor, action: COVER_LINE_ACTION, entity_type: "content_item", entity_id: post.id, details: { line: coverLine, key: coverLineKey(title, words.hook), by: "ai" } });
    // A script that came back under a title like another post's is shown to
    // the owner under Possible repeats (checked by words, no AI).
    try {
      const { comparablePosts, flagRepeat } = await import("./repeats-server");
      const { repeatOf, wordWeights } = await import("./repeats");
      others ??= await comparablePosts(db, brandId);
      const pool = others.filter((o) => o.id !== post.id);
      const like = repeatOf(title, pool, wordWeights([title, ...pool.map((o) => o.title)]));
      if (like) await flagRepeat(db, brandId, post.id, like.id, "words");
    } catch {
      // The check is a help; the script is saved either way.
    }
  }
  if (result.written.length > 0) {
    const ready = result.written.filter((w) => w.status === "ready_for_approval").length;
    await db.from("notifications").insert({
      brand_id: brandId,
      type: "approval",
      title: `${result.written.length} post${result.written.length === 1 ? "" : "s"} written (${by === "chat" ? "with ChatGPT" : by === "session" ? "in the build session" : "GitHub worker"})`,
      body: `${ready} ready for your approval${result.written.length - ready > 0 ? `, ${result.written.length - ready} under Fix and approve (the rules found points to check)` : ""}.`,
      link: "/needs-me",
    });
  }
  return result;
}

// What a chat app needs to plan a campaign: the brand (short form), its
// pillars, and the posts it already has (so none is repeated).
export async function planningContext(db: SupabaseClient, brand: { id: string; name: string }): Promise<{ context: string; pillars: { id: string; name: string }[]; recent: string[]; events: import("@/lib/campaigns/seasonal").PlanEvent[]; seriesTitles: string[] }> {
  // The coming festivals and events (the owner's standing rule), for the
  // prompt to keep those that fall in the campaign's dates.
  const eventsP = (async () => {
    const { SEASONAL_ACTION, parseSeasonalSetting } = await import("@/lib/campaigns/seasonal");
    const { data: row } = await db.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", SEASONAL_ACTION).order("id", { ascending: false }).limit(1);
    if (!parseSeasonalSetting((row?.[0] as { details?: unknown } | undefined)?.details ?? null).enabled) return [];
    const { liveEvents } = await import("@/lib/campaigns/seasonal-server");
    return (await liveEvents(db, brand.id, new Date().toISOString().slice(0, 10), 120)).events;
  })().catch(() => []);
  // Every series episode made or planned (not rejected), for the next numbers;
  // and what the published posts' results say this audience watches.
  const seriesP = (async () => {
    const { SERIES } = await import("./series");
    const { data } = await db.from("content_items").select("title").eq("brand_id", brand.id).neq("status", "rejected").or(SERIES.map((s) => `title.ilike.${s.name.replace(/[,()]/g, "")} #*`).join(",")).limit(500);
    return ((data ?? []) as { title: string }[]).map((r) => r.title);
  })().catch(() => [] as string[]);
  const resultsP = (async () => {
    const { resultsBriefFor } = await import("@/lib/social/results");
    return resultsBriefFor(db, brand.id);
  })().catch(() => "");
  const [context, { data: pillarRows }, { data: recentRows }, events, seriesTitles, results] = await Promise.all([
    loadBrandContext(db, brand.id, false),
    db.from("content_pillars").select("id, name, status").eq("brand_id", brand.id).eq("status", "approved").order("sort_order"),
    // Only topics that go out (approved, scheduled or published): a draft or a
    // post not approved yet may never be published, so it does not block its topic.
    db.from("content_items").select("title").eq("brand_id", brand.id).in("status", ["approved", "published"]).order("created_at", { ascending: false }).limit(300),
    eventsP,
    seriesP,
    resultsP,
  ]);
  return {
    context: `You plan social media posts for ${brand.name}.\n\n${compactContext(context.text, 9_000)}${results ? `\n\n${results}` : ""}`,
    pillars: ((pillarRows ?? []) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name })),
    recent: ((recentRows ?? []) as { title: string }[]).map((r) => r.title),
    events,
    seriesTitles,
  };
}

// Posts for a campaign planned in a chat app: the ideas pasted back become
// the campaign's ideas and its posts, dated on the shared calendar (no
// words yet). Ideas that repeat an existing post are left out (by their
// words, no AI). The posts are kept for the owner to write in a batch for
// three days (nothing else writes them meanwhile).
export async function postsFromIdeas(
  db: SupabaseClient,
  brand: { id: string; primary_language?: string | null },
  userId: string,
  campaign: { id: string; name: string; starts_on: string | null; ends_on: string | null },
  text: string,
): Promise<{ ok: boolean; message: string; count: number }> {
  const { parseIdeas, matchPillar } = await import("./plan-core");
  const ideas = parseIdeas(text);
  if (ideas.length === 0) return { ok: false, count: 0, message: "No topics were found in that text. Paste ChatGPT's whole reply, including the [ and ] around it." };
  const { data: pillarRows } = await db.from("content_pillars").select("id, name").eq("brand_id", brand.id).eq("status", "approved");
  const pillars = (pillarRows ?? []) as { id: string; name: string }[];
  const { data: ideaRows, error: ideaError } = await db
    .from("ideas")
    .insert(ideas.map((i) => ({ brand_id: brand.id, campaign_id: campaign.id, pillar_id: matchPillar(i.pillar, pillars), title: i.title, angle: i.angle || null, status: "new", created_by: userId })))
    .select("id, title, pillar_id");
  if (ideaError) return { ok: false, count: 0, message: ideaError.message };
  const formatOf = new Map(ideas.map((i) => [i.title, i.format]));
  const { dropRepeatIdeas } = await import("./repeats-server");
  const { keep, dropped } = await dropRepeatIdeas(db, brand.id, (ideaRows ?? []) as { id: string; title: string; pillar_id: string | null }[], { meaning: false });
  if (keep.length === 0) return { ok: false, count: 0, message: `All ${dropped.length} topics repeat posts you already have. Ask ChatGPT for different topics.` };
  const { defaultWindow } = await import("@/lib/campaigns/schedule");
  const window = defaultWindow(new Date(), campaign.starts_on, campaign.ends_on);
  const { datesForPosts } = await import("@/lib/campaigns/calendar");
  const dates = await datesForPosts(db, brand, window.start, window.end, keep.length);
  const { data: posts, error: postError } = await db
    .from("content_items")
    .insert(await (await import("./pillar-fill")).withPillars(db, keep.map((idea, i) => ({ brand_id: brand.id, campaign_id: campaign.id, idea_id: idea.id, pillar_id: idea.pillar_id, title: idea.title, format: formatOf.get(idea.title) ?? "short_video", language: brand.primary_language ?? "English", proposed_date: dates[i], created_by: userId }))))
    .select("id");
  if (postError) return { ok: false, count: 0, message: postError.message };
  await db.from("ideas").update({ status: "used" }).in("id", keep.map((i) => i.id));
  const ids = ((posts ?? []) as { id: string }[]).map((p) => p.id);
  await claimPosts(db, brand.id, userId, ids);
  // The same topic in other words is found after the posts are made (one
  // request to a free model, when one is answering): such pairs are shown
  // under Needs me → Possible repeats for the owner to decide.
  const created = keep.map((idea, i) => ({ id: ids[i], title: idea.title })).filter((p) => p.id);
  try {
    const { after } = await import("next/server");
    after(async () => {
      try {
        const { comparablePosts, flagRepeat, meaningRepeats } = await import("./repeats-server");
        const others = (await comparablePosts(db, brand.id)).filter((p) => !ids.includes(p.id));
        for (const found of await meaningRepeats(db, brand.id, created, others)) await flagRepeat(db, brand.id, found.idea.id, found.like.id, "meaning");
      } catch {
        // Without an answer, the check by words stands.
      }
    });
  } catch {
    // Outside a request (tests): no background check.
  }
  const { enqueue } = await import("./queue");
  await enqueue(db, brand.id, ids);
  return {
    ok: true,
    count: ids.length,
    message: `${ids.length} post${ids.length === 1 ? "" : "s"} added to “${campaign.name}”, dated ${window.start} to ${window.end}${dropped.length ? ` (${dropped.length} left out: they repeat posts you already have)` : ""}. Next: step 2, get their scripts.`,
  };
}
