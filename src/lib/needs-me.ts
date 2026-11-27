import "server-only";
import { after } from "next/server";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COMMON_QUESTIONS_ACTION, missingFacts, OWNER_QUESTIONS_ACTION, parseCommonQuestions, parseOwnerQuestions, type MissingFact, type OwnerQuestions } from "@/lib/content/owner-questions-core";
import { isSocialPlatform, PLATFORM_LABEL } from "@/lib/social/core";
import { connectionNotice } from "@/lib/social/health-core";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { AUTO_BUILD_ACTION, MAX_AUTO_BUILDS, outputState } from "@/lib/media/build-missing-core";
import { openCollabTodos, type CollabTodo } from "@/lib/social/collab-todo";
import { readOwnerTodos } from "@/lib/owner-todos";
import type { OwnerTodo } from "@/lib/owner-todos-core";

// Everything that waits for the owner, in one list: posts to approve, posts
// that need their answers or edits, campaign suggestions, channels that
// failed or must be connected again, personal facts to confirm and a Brand
// Constitution to approve. Each is read from the live state, so it leaves
// the list by itself once it has been dealt with.

export type NeedGroup = "answer" | "approve" | "edit" | "channel" | "suggestion" | "knowledge" | "constitution";
export type NeedPost = { id: string; title: string; date: string | null; format: string; score: number | null };
export type NeedsMe = {
  approve: NeedPost[];
  // Campaigns whose posts do not fit their dates (the owner chooses).
  offDates: import("@/lib/campaigns/calendar").CampaignDates[];
  // Approved, not yet sent to any channel: the owner watches the finished
  // video and slides, then schedules. `ready` is false while they are built.
  schedule: (NeedPost & { output: string; ready: boolean })[];
  // The reserve shelf: approved, video (or slides) finished, no date. Not
  // the owner's job: the keeper uses them for empty posting times. Shown so
  // the owner can see and schedule them.
  reserve: (NeedPost & { output: string })[];
  // Approved, with the video or slides still being made (started by
  // themselves): not the owner's job, they move to Ready to schedule.
  building: (NeedPost & { output: string })[];
  // Approved, but the video or slides could not be made after several tries.
  buildFailed: (NeedPost & { reason: string })[];
  // Collaborator videos out on YouTube whose Collab is still to be added in Studio.
  collabs: CollabTodo[];
  // Setup only the owner can do (a key, a password), checked by the app itself.
  setup: OwnerTodo[];
  answer: (NeedPost & { questions: OwnerQuestions })[];
  // Every fact the waiting posts still need, each shown once.
  facts: MissingFact[];
  edit: (NeedPost & { summary: string | null })[];
  suggestions: { id: string; name: string; objective: string; start: string | null; end: string | null; posts: number }[];
  channels: { key: string; title: string; detail: string; href: string }[];
  knowledgeToConfirm: number;
  // Facts that can change (prices, rules) recorded over a year ago: no
  // longer used in posts until the owner updates them.
  knowledgeToRefresh: number;
  // The next 3 days: posting times, and how many have a scheduled post.
  coming: { date: string; slots: number; scheduled: number; approved: number; planned: number }[];
  shelf: { approved: number; waiting: number };
  // Posts waiting for the owner to get their scripts from ChatGPT (copy and
  // paste): in a campaign set to "You, with ChatGPT", copied into a chat, or
  // all planned posts when that is the writing choice in Settings.
  scripts: number;
  // Posts sent back with a note whose rewrite waits for the owner's ChatGPT
  // (written in a chat app, so no AI rewrites them).
  rewrites: (NeedPost & { note: string | null })[];
  constitution: { version: number } | null;
  total: number;
};

type PostRow = { id: string; title: string; proposed_date: string | null; format: string; quality_score: number | null; status: string; quality_summary?: string | null };
const post = (r: PostRow): NeedPost => ({ id: r.id, title: r.title, date: r.proposed_date, format: r.format, score: r.quality_score });

export const readNeedsMe = cache(async (db: SupabaseClient, brand: { id: string; role: string; timezone?: string | null }): Promise<NeedsMe> => {
  const owner = brand.role === "owner";
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString();
  // The parts that depend on nothing below start now and run alongside the
  // rest (each is a few database reads; together they took a second in turn).
  const collabsP = owner ? openCollabTodos(db, brand.id).catch(() => []) : Promise.resolve([]);
  const offDatesP = owner ? import("@/lib/campaigns/calendar").then((m) => m.campaignsOffDates(db, brand)).catch(() => []) : Promise.resolve([]);
  const setupP = owner ? readOwnerTodos(db, brand.id).then((todos) => todos.filter((t) => t.state === "todo")).catch(() => []) : Promise.resolve([]);
  const comingP = (async (): Promise<{ coming: NeedsMe["coming"]; shelf: NeedsMe["shelf"] }> => {
    try {
      const { comingDays, readKeeper } = await import("@/lib/content/keeper");
      const [settings, { data: undated }] = await Promise.all([
        readKeeper(db, brand.id),
        db.from("content_items").select("status").eq("brand_id", brand.id).is("proposed_date", null).in("status", ["approved", "ready_for_approval"]).limit(500),
      ]);
      const { state } = await comingDays(db, { id: brand.id, timezone: brand.timezone ?? null }, settings, 3);
      const rows = (undated ?? []) as { status: string }[];
      return {
        coming: state.map(({ date, slots, scheduled, approved, planned }) => ({ date, slots, scheduled, approved, planned })),
        shelf: { approved: rows.filter((r) => r.status === "approved").length, waiting: rows.filter((r) => r.status === "ready_for_approval").length },
      };
    } catch {
      // The panel is a convenience; Needs me works without it.
      return { coming: [], shelf: { approved: 0, waiting: 0 } };
    }
  })();
  const scriptsP = (async (): Promise<number> => {
    if (!owner) return 0;
    try {
      const { claimedIds, readWritingMode } = await import("@/lib/content/batch");
      const { readCampaignWriting } = await import("@/lib/campaigns/writing");
      const [mode, claimed, chat, { data: drafts }] = await Promise.all([
        readWritingMode(db, brand.id),
        claimedIds(db, brand.id),
        readCampaignWriting(db, brand.id),
        db.from("content_items").select("id, script, campaign_id").eq("brand_id", brand.id).eq("status", "draft").limit(500),
      ]);
      return ((drafts ?? []) as { id: string; script: string | null; campaign_id: string | null }[]).filter(
        (r) => !(r.script ?? "").trim() && (mode.mode === "batch" || claimed.has(r.id) || (r.campaign_id !== null && chat.get(r.campaign_id) === "chat")),
      ).length;
    } catch {
      // A convenience; Needs me works without it.
      return 0;
    }
  })();
  // Rewrites waiting for ChatGPT: posts with words already, held for the owner's chat app.
  const rewritesP = (async (): Promise<NeedsMe["rewrites"]> => {
    if (!owner) return [];
    const { data: jobs } = await db.from("generation_jobs").select("content_id").eq("brand_id", brand.id).eq("status", "waiting").ilike("last_error", "Waiting for you to write it with ChatGPT%").limit(500);
    const ids = ((jobs ?? []) as { content_id: string }[]).map((j) => j.content_id);
    if (ids.length === 0) return [];
    const { data: rows } = await db.from("content_items").select("id, title, proposed_date, format, quality_score, status, script, revision_note").in("id", ids).in("status", ["ready_for_approval", "needs_revision", "draft"]).limit(200);
    return ((rows ?? []) as (PostRow & { script: string | null; revision_note: string | null })[])
      .filter((r) => (r.script ?? "").trim().length > 0)
      .map((r) => ({ ...post(r), note: r.revision_note }));
  })().catch(() => []);
  // The TeraBox archive, when it has stopped (an expired login, or TeraBox changed).
  const archiveP = (async (): Promise<NeedsMe["channels"][number] | null> => {
    if (!owner || !adminConfigured()) return null;
    const admin = createAdminClient();
    const { count: hasArchive } = await admin.from("storage_targets").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("provider", "terabox");
    if ((hasArchive ?? 0) === 0) return null;
    const { readArchiveHealth } = await import("@/lib/storage/archive");
    const { KIND_TEXT } = await import("@/lib/storage/terabox-core");
    const archive = await readArchiveHealth(admin, brand.id).catch(() => null);
    return archive?.state === "broken" && archive.kind
      ? { key: "terabox", title: `TeraBox archive stopped: ${KIND_TEXT[archive.kind].title}`, detail: `${KIND_TEXT[archive.kind].fix} Videos already in TeraBox are safe; new ones stay in your main storage meanwhile.`, href: "/storage#terabox" }
      : null;
  })().catch(() => null);
  const [approveR, editR, questionsR, proposalsR, failedR, knowledgeR, docsR, connsR, staleR, approvedR] = await Promise.all([
    db.from("content_items").select("id, title, proposed_date, format, quality_score, status").eq("brand_id", brand.id).eq("status", "ready_for_approval").order("proposed_date", { ascending: true, nullsFirst: false }).limit(200),
    db.from("content_items").select("id, title, proposed_date, format, quality_score, status, quality_summary").eq("brand_id", brand.id).eq("status", "needs_revision").order("proposed_date", { ascending: true, nullsFirst: false }).limit(200),
    db.from("audit_logs").select("entity_id, details").eq("brand_id", brand.id).eq("action", OWNER_QUESTIONS_ACTION).order("id", { ascending: false }).limit(500),
    db.from("campaign_proposals").select("id, payload").eq("brand_id", brand.id).eq("status", "proposed").order("created_at", { ascending: false }).limit(20),
    db.from("publish_jobs").select("content_id, platform, error, updated_at").eq("brand_id", brand.id).eq("status", "failed").order("updated_at", { ascending: false }).limit(50),
    db.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("verified", false),
    db.from("brand_documents").select("version, status").eq("brand_id", brand.id).eq("kind", "constitution").in("status", ["draft", "proposed"]).limit(1),
    db.from("social_connections").select("id, platform, enabled").eq("brand_id", brand.id).eq("enabled", true),
    db.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("verified", true).contains("tags", ["time-sensitive"]).lt("created_at", yearAgo),
    db.from("content_items").select("id, title, proposed_date, format, quality_score, status, video_asset_id, render_status, render_error, slides_status, slide_asset_ids").eq("brand_id", brand.id).eq("status", "approved").order("proposed_date", { ascending: true, nullsFirst: false }).limit(200),
  ]);

  // Approved posts with no channel job yet: waiting for the owner to schedule.
  type ApprovedRow = PostRow & { video_asset_id: string | null; render_status: string | null; render_error: string | null; slides_status: string | null; slide_asset_ids: string[] | null };
  const approvedRows = (approvedR.data ?? []) as ApprovedRow[];
  const { data: jobRows } = approvedRows.length
    ? await db.from("publish_jobs").select("content_id").in("content_id", approvedRows.map((r) => r.id)).in("status", ["queued", "publishing", "published"])
    : { data: [] };
  const sent = new Set(((jobRows ?? []) as { content_id: string }[]).map((j) => j.content_id));
  const unsent = approvedRows.filter((r) => !sent.has(r.id));
  // How often the worker has already started each unfinished post again: a
  // post past the limit is shown to the owner instead of "being made".
  const unfinished = unsent.filter((r) => !r.video_asset_id && (r.slide_asset_ids ?? []).length === 0).map((r) => r.id);
  const { data: buildTries } = unfinished.length
    ? await db.from("audit_logs").select("entity_id").eq("action", AUTO_BUILD_ACTION).in("entity_id", unfinished).gte("created_at", new Date(Date.now() - 14 * 86_400_000).toISOString()).limit(2000)
    : { data: [] };
  const triesOf = new Map<string, number>();
  for (const t of (buildTries ?? []) as { entity_id: string }[]) triesOf.set(t.entity_id, (triesOf.get(t.entity_id) ?? 0) + 1);
  const schedule: NeedsMe["schedule"] = [];
  const reserve: NeedsMe["reserve"] = [];
  const building: NeedsMe["building"] = [];
  const buildFailed: NeedsMe["buildFailed"] = [];
  for (const r of unsent) {
    const idle = !["voicing", "voiced", "rendering"].includes(String(r.render_status ?? "")) && r.slides_status !== "pending" && r.slides_status !== "rendering";
    const stuck = idle && !r.video_asset_id && (r.slide_asset_ids ?? []).length === 0 && (triesOf.get(r.id) ?? 0) >= MAX_AUTO_BUILDS ? (r.render_error ?? "The video could not be made.") : null;
    const state = outputState({ format: r.format, hasVideo: Boolean(r.video_asset_id), renderStatus: r.render_status, slideCount: (r.slide_asset_ids ?? []).length, slidesStatus: r.slides_status, stuck });
    if (state.ready && !r.proposed_date) reserve.push({ ...post(r), output: state.label });
    else if (state.ready) schedule.push({ ...post(r), output: state.label, ready: true });
    else if (stuck) buildFailed.push({ ...post(r), reason: stuck.slice(0, 200) });
    else building.push({ ...post(r), output: state.label });
  }

  // Posts waiting for the owner's answers: the latest questions of each post, not yet answered.
  const latest = new Map<string, OwnerQuestions | null>();
  for (const row of (questionsR.data ?? []) as { entity_id: string; details: unknown }[]) if (!latest.has(row.entity_id)) latest.set(row.entity_id, parseOwnerQuestions(row.details));
  // A question is shown only once it has been checked against Personal
  // knowledge (suggestedAt), so nothing the owner already answered appears.
  const openIds = [...latest.entries()].filter(([, q]) => q && !q.answered && Boolean(q.suggestedAt)).map(([id]) => id);
  const { data: openPosts } = openIds.length
    ? await db.from("content_items").select("id, title, proposed_date, format, quality_score, status").eq("brand_id", brand.id).in("id", openIds).not("status", "in", "(approved,published,in_review)")
    : { data: [] };
  const answer = ((openPosts ?? []) as PostRow[]).map((r) => ({ ...post(r), questions: latest.get(r.id)! }));
  // "Answer once": the stored groups, limited to the questions still waiting.
  const { data: commonRows } = answer.length > 1 ? await db.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", COMMON_QUESTIONS_ACTION).order("id", { ascending: false }).limit(1) : { data: [] };
  const storedCommon = parseCommonQuestions((commonRows?.[0] as { details?: unknown } | undefined)?.details ?? null);
  const openList = answer.flatMap((a) => a.questions.questions.map((question, i) => ({ postId: a.id, postTitle: a.title, question, suggestion: a.questions.suggestions?.[i] ?? "" })));
  const facts = missingFacts(openList, storedCommon?.groups ?? []);
  const answering = new Set(answer.map((a) => a.id));

  // Channels that failed for a post, and connections that ended or end soon.
  const failed = (failedR.data ?? []) as { content_id: string; platform: string; error: string | null }[];
  const failedIds = [...new Set(failed.map((f) => f.content_id))];
  const { data: failedPosts } = failedIds.length ? await db.from("content_items").select("id, title").in("id", failedIds) : { data: [] };
  const titleOf = new Map(((failedPosts ?? []) as { id: string; title: string }[]).map((p) => [p.id, p.title]));
  const channels: NeedsMe["channels"] = [];
  for (const id of failedIds) {
    const jobs = failed.filter((f) => f.content_id === id);
    const names = jobs.map((j) => (isSocialPlatform(j.platform) ? PLATFORM_LABEL[j.platform] : j.platform)).join(", ");
    channels.push({ key: `failed:${id}`, title: `Not published on ${names}: ${titleOf.get(id) ?? "a post"}`, detail: (jobs[0].error ?? "The channel refused it.").slice(0, 220), href: `/content/${id}` });
  }
  const conns = (connsR.data ?? []) as { id: string; platform: string }[];
  if (conns.length > 0 && adminConfigured()) {
    const { readHealth } = await import("@/lib/social/health");
    const health = await readHealth(createAdminClient(), conns.map((c) => c.id));
    for (const c of conns) {
      if (!isSocialPlatform(c.platform)) continue;
      const notice = connectionNotice(health.get(c.id) ?? null, new Date(), brand.timezone ?? null, c.platform);
      if (notice.tone === "ended" || notice.tone === "soon") channels.push({ key: `conn:${c.id}`, title: `${PLATFORM_LABEL[c.platform]}: ${notice.tone === "ended" ? "connect again" : "connect again soon"}`, detail: notice.text, href: "/publish" });
    }
  }
  const archiveEntry = await archiveP;
  if (archiveEntry) channels.push(archiveEntry);

  const proposals = ((proposalsR.data ?? []) as { id: string; payload: { name?: string; objective?: string; startDate?: string; endDate?: string; targetCount?: number } }[]).map((p) => ({
    id: p.id,
    name: p.payload.name ?? "Campaign suggestion",
    objective: p.payload.objective ?? "",
    start: p.payload.startDate ?? null,
    end: p.payload.endDate ?? null,
    posts: p.payload.targetCount ?? 0,
  }));

  // The coming days and the reserve shelf (slot keeper), the scripts waiting
  // for ChatGPT, collaborator steps, campaigns off their dates (the owner
  // chooses), and setup only the owner can do: started at the top.
  const [{ coming, shelf }, scripts, collabs, offDates, setup, rewrites] = await Promise.all([comingP, scriptsP, collabsP, offDatesP, setupP, rewritesP]);
  const result: NeedsMe = {
    // A post sent back for a ChatGPT rewrite waits under Rewrites, not here.
    approve: owner ? ((approveR.data ?? []) as PostRow[]).filter((r) => !rewrites.some((w) => w.id === r.id)).map(post) : [],
    schedule: owner ? schedule : [],
    reserve: owner ? reserve : [],
    building: owner ? building : [],
    buildFailed: owner ? buildFailed : [],
    collabs,
    offDates,
    setup,
    answer: owner ? answer : [],
    facts: owner ? facts : [],
    edit: ((editR.data ?? []) as PostRow[]).filter((r) => !answering.has(r.id)).map((r) => ({ ...post(r), summary: r.quality_summary ?? null })),
    suggestions: owner ? proposals : [],
    channels: owner ? channels : [],
    knowledgeToConfirm: owner ? (knowledgeR.count ?? 0) : 0,
    knowledgeToRefresh: owner ? (staleR.count ?? 0) : 0,
    coming,
    shelf,
    scripts,
    rewrites,
    constitution: owner && (docsR.data ?? [])[0] ? { version: Number((docsR.data ?? [])[0].version) } : null,
    total: 0,
  };
  result.total = result.approve.length + result.schedule.length + result.buildFailed.length + result.collabs.length + result.offDates.length + result.setup.length + result.answer.length + result.edit.length + result.suggestions.length + result.channels.length + result.rewrites.length + (result.scripts > 0 ? 1 : 0) + (result.knowledgeToConfirm > 0 ? 1 : 0) + (result.knowledgeToRefresh > 0 ? 1 : 0) + (result.constitution ? 1 : 0);
  return result;
});

// How many things wait for the owner, for the badge in the menu. A count
// under 30 seconds old is used as it is; one up to 10 minutes old is shown at
// once and read again in the background (after the page is sent), so moving
// between pages never waits for it. The Needs me page itself reads afresh.
const FRESH_MS = 30_000;
const STALE_MS = 10 * 60_000;
type Counts = { total: number; setup: number };
const counted = new Map<string, { at: number } & Counts>();
const refreshing = new Set<string>();
// Setup only the owner can do (To-do) and connections that ended or stopped:
// the "!" on the menu's Setup and health section.
const countsOf = (n: NeedsMe): Counts => ({ total: n.total, setup: n.setup.length + n.channels.filter((c) => c.key.startsWith("conn:") || c.key === "terabox").length });

export async function needsMeCounts(db: SupabaseClient, brand: { id: string; role: string; timezone?: string | null }): Promise<Counts> {
  const key = `${brand.id}:${brand.role}`;
  const hit = counted.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < FRESH_MS) return hit;
  if (hit && age < STALE_MS && adminConfigured()) {
    if (!refreshing.has(key)) {
      refreshing.add(key);
      // Read with the server's own key: the request's cookies are gone by then.
      after(async () => {
        try {
          counted.set(key, { at: Date.now(), ...countsOf(await readNeedsMe(createAdminClient(), brand)) });
        } catch {
          // The next page view tries again.
        } finally {
          refreshing.delete(key);
        }
      });
    }
    return hit;
  }
  const fresh = countsOf(await readNeedsMe(db, brand));
  counted.set(key, { at: Date.now(), ...fresh });
  return fresh;
}

export async function needsMeCount(db: SupabaseClient, brand: { id: string; role: string; timezone?: string | null }): Promise<number> {
  return (await needsMeCounts(db, brand)).total;
}
