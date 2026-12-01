import { cleanContext, footageMode } from "@/lib/media/footage-narration";
import { footageBrief, footageSource, queueFootage, saveFootageBrief } from "@/lib/media/footage-queue";
import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { queueWorkerVoice } from "@/lib/media/voice-queue";
import { startSelfTest, type SelfTest } from "@/lib/self-test";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { runSystemCheck } from "@/lib/system-check";
import { tally, verdict } from "@/lib/system-check-core";
import { startRenderWorker } from "@/lib/worker-dispatch";

export const maxDuration = 300;

// The system check as data, for whoever holds the worker password: every stage
// with what was found and what to do. "?deep=1" also sends one tiny request to
// an AI model; "?selftest=1" first starts the start-to-end test (one video
// post and one carousel from the ready-made library, awaiting approval);
// "?post=<id>" reports where one post stands instead, "?rebuild=<id>"
// builds one post's video again, and "?refootage=<id>" edits a post's footage again.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const params = request.nextUrl.searchParams;
  const only = params.get("brand");
  let query = admin.from("brands").select("id, name, created_by, timezone, primary_language").order("created_at").limit(1);
  if (only && /^[0-9a-f-]{36}$/i.test(only)) query = query.eq("id", only);
  const { data: brands } = await query;
  const brand = brands?.[0];
  if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });

  // "?post=<id>": where one post stands on the production line, with the ids
  // of what was made for it, so a finished test can be inspected.
  const postId = params.get("post");
  if (postId && /^[0-9a-f-]{36}$/i.test(postId)) {
    const { data: post } = await admin
      .from("content_items")
      .select("id, title, format, language, status, render_status, render_error, voice_seconds, voiceover_asset_id, video_asset_id, slides_status, slides_error, slide_asset_ids, hook, script, caption, hashtags, quality_summary")
      .eq("id", postId)
      .eq("brand_id", brand.id)
      .maybeSingle();
    if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
    const { data: jobs } = await admin.from("publish_jobs").select("platform, status, scheduled_at, attempts, error, external_post_id, updated_at").eq("content_id", postId);
    return NextResponse.json({ post, jobs });
  }

  // "?courseplan=<series key>": a course's launch day, its calendar (trailer
  // and every episode), the posts made so far and what is made next.
  // "&launch=YYYY-MM-DD" sets (or moves) the launch day first, and "&run=1"
  // makes the next post now instead of on the worker's next pass.
  const planKey = params.get("courseplan");
  if (planKey) {
    const { seriesByKey, seriesOf, seriesTitlePattern } = await import("@/lib/content/series");
    const { COURSE_LAUNCH_ACTION, courseCalendar, launchConfirmed, nextCourseStep, parseLaunch } = await import("@/lib/content/course-launch-core");
    const series = seriesByKey(planKey);
    if (!series?.course) return NextResponse.json({ error: "No such course" }, { status: 404 });
    const setTo = params.get("launch");
    if (setTo) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(setTo)) return NextResponse.json({ error: "launch must be YYYY-MM-DD" }, { status: 400 });
      await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: COURSE_LAUNCH_ACTION, entity_type: "brand", entity_id: brand.id, details: { series: series.key, start: setTo } });
    }
    // "&move=<episode>:YYYY-MM-DD": the owner's new date for one episode
    // (kept like a date moved in the calendar; later episodes follow it).
    const move = /^(\d{1,2}):(\d{4}-\d{2}-\d{2})$/.exec(params.get("move") ?? "");
    if (move) {
      const { data: found } = await admin.from("content_items").select("id, title, proposed_date").eq("brand_id", brand.id).neq("status", "rejected").ilike("title", seriesTitlePattern(series, Number(move[1]))).limit(5);
      const post = ((found ?? []) as { id: string; title: string; proposed_date: string | null }[]).find((p) => seriesOf(p.title)?.episode === Number(move[1]));
      if (!post) return NextResponse.json({ error: `Episode ${move[1]} has no post yet` }, { status: 404 });
      await admin.from("content_items").update({ proposed_date: move[2] }).eq("id", post.id);
      const { OWNER_DATE_ACTION } = await import("@/lib/campaigns/calendar-core");
      await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: OWNER_DATE_ACTION, entity_type: "content_item", entity_id: post.id, details: { date: move[2], from: post.proposed_date, by: "owner, in the build session" } });
    }
    let made: string[] = [];
    if (params.get("run") === "1") {
      const { keepCourses } = await import("@/lib/content/long-videos");
      made = await keepCourses(admin);
    }
    // "&prepare=1": every remaining episode created now, dated in turn, for a
    // build session to write (the owner asked for the whole course at once).
    if (params.get("prepare") === "1") {
      const { keepCourses } = await import("@/lib/content/long-videos");
      made = await keepCourses(admin, new Date(), { brandId: brand.id, series: series.key });
    }
    const { data: launchRows } = await admin.from("audit_logs").select("details, created_at").eq("brand_id", brand.id).eq("action", COURSE_LAUNCH_ACTION).order("id", { ascending: false }).limit(20);
    const launch = ((launchRows ?? []) as { details: unknown }[]).map((r) => parseLaunch(r.details)).find((l) => l?.series === series.key) ?? null;
    const { data: rows } = await admin.from("content_items").select("id, title, status, proposed_date, render_status, campaign_id").eq("brand_id", brand.id).neq("status", "rejected").ilike("title", seriesTitlePattern(series)).limit(300);
    const posts = ((rows ?? []) as { id: string; title: string; status: string; proposed_date: string | null; render_status: string | null; campaign_id: string | null }[]).filter((p) => seriesOf(p.title)?.key === series.key).sort((a, b) => (seriesOf(a.title)?.episode ?? 0) - (seriesOf(b.title)?.episode ?? 0));
    const asPosts = posts.map((p) => ({ title: p.title, status: p.status, date: p.proposed_date }));
    // Dates the owner set by moving a post in the calendar.
    const { OWNER_DATE_ACTION } = await import("@/lib/campaigns/calendar-core");
    const { data: moved } = posts.length ? await admin.from("audit_logs").select("entity_id, details, created_at").eq("action", OWNER_DATE_ACTION).in("entity_id", posts.map((p) => p.id)).order("id", { ascending: false }).limit(100) : { data: [] };
    const ownerDates = ((moved ?? []) as { entity_id: string; details: { date?: string } | null; created_at: string }[]).map((m) => ({ post: m.entity_id, date: m.details?.date ?? null, at: m.created_at }));
    const today = new Date().toISOString().slice(0, 10);
    return NextResponse.json({
      launch,
      confirmed: launchConfirmed(asPosts),
      made,
      next: launch ? nextCourseStep(series, launch, asPosts, today) : null,
      posts: await Promise.all(posts.map(async (p) => {
        const { readCompanion } = await import("@/lib/content/course-companion");
        const { companionKey } = await import("@/lib/content/course-companion-core");
        const { data: full } = await admin.from("content_items").select("script").eq("id", p.id).maybeSingle();
        const c = await readCompanion(admin, p.id).catch(() => null);
        return { ...p, code: `P-${p.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`, companion: c ? (c.key === companionKey((full as { script?: string | null } | null)?.script) ? "current" : "old") : "none" };
      })),
      ownerDates,
      campaigns: await (async () => {
        const ids = [...new Set(posts.map((p) => p.campaign_id).filter((x): x is string => Boolean(x)))];
        if (!ids.length) return [];
        const { data: cs } = await admin.from("campaigns").select("id, name, status, starts_on, ends_on, pillar_id").in("id", ids);
        return (cs ?? []).map((c) => ({ ...c, posts: posts.filter((p) => p.campaign_id === (c as { id: string }).id).length }));
      })(),
      calendar: launch ? courseCalendar(series, launch.start) : [],
    });
  }

  // "?archiveplan=1": the TeraBox archive's plan (read only): the published
  // videos due to move now, and whether today's free downloads let them.
  if (params.get("archiveplan") === "1") {
    const { archivePlan, readArchiveSettings, readArchiveHealth } = await import("@/lib/storage/archive");
    const settings = await readArchiveSettings(admin, brand.id);
    const health = await readArchiveHealth(admin, brand.id).catch(() => null);
    const { due } = await archivePlan(admin, brand.id, settings.afterDays ?? 7);
    const { checkRead } = await import("@/lib/storage/read-budget");
    const first = due[0];
    const decision = first ? await checkRead(first.asset.id, "background").catch((e) => ({ ok: false, reason: String(e) })) : null;
    const { data: published } = await admin.from("content_items").select("id").eq("brand_id", brand.id).eq("status", "published").limit(1000);
    return NextResponse.json({
      afterDays: settings.afterDays,
      health,
      publishedPosts: (published ?? []).length,
      dueNow: due.length,
      dueMb: Math.round(due.reduce((n, d) => n + Number(d.asset.size_bytes ?? 0), 0) / 104857.6) / 10,
      due: due.slice(0, 20).map((d) => ({ post: d.post.id, title: String(d.post.title ?? "").slice(0, 60), outAt: d.outAt, mb: Math.round(Number(d.asset.size_bytes ?? 0) / 104857.6) / 10, from: d.asset.storage_target_id })),
      firstReadToday: decision,
      // Every published post with its video in main storage: when its last
      // channel went out, and any channel not yet out (which holds it back).
      waiting: await (async () => {
        const { data: posts } = await admin.from("content_items").select("id, title, video_asset_id").eq("brand_id", brand.id).eq("status", "published").not("video_asset_id", "is", null).limit(500);
        const list = (posts ?? []) as { id: string; title: string; video_asset_id: string }[];
        if (!list.length) return [];
        const { data: assets } = await admin.from("media_assets").select("id, storage_target_id, size_bytes").in("id", list.map((p) => p.video_asset_id));
        const { data: targets } = await admin.from("storage_targets").select("id, provider").eq("brand_id", brand.id);
        const s3 = new Set(((targets ?? []) as { id: string; provider: string }[]).filter((t) => t.provider !== "terabox").map((t) => t.id));
        const onS3 = new Map(((assets ?? []) as { id: string; storage_target_id: string | null; size_bytes: number | null }[]).filter((a) => a.storage_target_id && s3.has(a.storage_target_id)).map((a) => [a.id, a]));
        const { data: jobs } = await admin.from("publish_jobs").select("content_id, platform, status, published_at, updated_at").in("content_id", list.map((p) => p.id));
        const rows = list.filter((p) => onS3.has(p.video_asset_id)).map((p) => {
          const mine = ((jobs ?? []) as { content_id: string; platform: string; status: string; published_at: string | null; updated_at: string }[]).filter((j) => j.content_id === p.id);
          const out = mine.filter((j) => j.status === "published").map((j) => j.published_at ?? j.updated_at).sort();
          return { title: p.title.slice(0, 50), lastOut: out.at(-1) ?? null, mb: Math.round(Number(onS3.get(p.video_asset_id)?.size_bytes ?? 0) / 104857.6) / 10, notOut: mine.filter((j) => j.status !== "published" && j.status !== "canceled").map((j) => `${j.platform}:${j.status}`) };
        });
        return rows.sort((a, b) => String(a.lastOut).localeCompare(String(b.lastOut)));
      })(),
    });
  }

  // "?bucketcheck=<name>": whether the storage table's bucket rule accepts a
  // name, without saving anything: the test row names a brand that does not
  // exist, so it is always refused, by the bucket rule (checked first) when
  // the name is not accepted, else by the missing brand.
  const bucketName = params.get("bucketcheck");
  if (bucketName) {
    const { error } = await admin.from("storage_targets").insert({ brand_id: "00000000-0000-0000-0000-000000000000", name: "Bucket rule test", provider: "terabox", endpoint: "https://www.terabox.com", region: "auto", bucket: bucketName.slice(0, 200), capacity_bytes: 1, enabled: false, priority: 999 });
    const message = error?.message ?? "saved (unexpected)";
    return NextResponse.json({ bucket: bucketName, accepted: /foreign key/i.test(message), answer: message });
  }

  // "?igresults=1": the Instagram results to-do's "Check now" (saved likewise).
  if (params.get("igresults") === "1") {
    const { probeInstagramInsights } = await import("@/lib/social/results");
    return NextResponse.json(await probeInstagramInsights(admin, brand.id));
  }

  // "?ytanalytics=1": the watch-time to-do's "Check now" (one small YouTube
  // Analytics request; the answer is saved, so the to-do updates itself).
  if (params.get("ytanalytics") === "1") {
    const { probeYouTubeAnalytics } = await import("@/lib/social/results");
    return NextResponse.json(await probeYouTubeAnalytics(admin, brand.id));
  }

  // "?reviewbrief=<post id>": the brief the app's reviewers are given for a
  // post (its brand rules, voice, playbook and lessons), to review it by.
  const reviewId = params.get("reviewbrief");
  if (reviewId && /^[0-9a-f-]{36}$/i.test(reviewId)) {
    const { loadBrief } = await import("@/lib/content/run");
    const { briefText } = await import("@/lib/content/produce");
    const loaded = await loadBrief(admin, reviewId);
    if (!loaded) return NextResponse.json({ error: "Post not found" }, { status: 404 });
    return NextResponse.json({ title: loaded.item.title, brief: briefText(loaded.brief) });
  }

  // "?play=<post id>": why a post's video does or does not play in the app:
  // the video and light copy on record, whether their files are listed, and
  // today's download budget decision for watching them.
  const playId = params.get("play");
  if (playId && /^[0-9a-f-]{36}$/i.test(playId)) {
    const { data: post } = await admin.from("content_items").select("id, title, render_status, render_error, video_asset_id").eq("id", playId).eq("brand_id", brand.id).maybeSingle();
    if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
    const { previewOf } = await import("@/lib/media/system-media");
    const { data: light } = await admin.from("media_assets").select("id").eq("brand_id", brand.id).contains("tags", [previewOf(playId)]).order("created_at", { ascending: false }).limit(1);
    const ids = [(post as { video_asset_id: string | null }).video_asset_id, (light?.[0] as { id?: string } | undefined)?.id].filter((x): x is string => Boolean(x));
    const { data: assets } = ids.length ? await admin.from("media_assets").select("id, name, size_bytes, storage_target_id, storage_path, created_at").in("id", ids) : { data: [] };
    const { checkRead, budgetView } = await import("@/lib/storage/read-budget");
    const decisions = await Promise.all(ids.map(async (id) => ({ id, preview: await checkRead(id, "preview") })));
    return NextResponse.json({ post, lightCopy: (light?.[0] as { id?: string } | undefined)?.id ?? null, assets, decisions, budget: await budgetView(admin, brand.id) });
  }

  // "?rebuild=<id>": build one post's video again from its voiceover, exactly
  // as the "rebuild" button on the post does.
  // ?aiusage=1: the last 30 days of AI calls, per day and per agent, with the
  // average size of a call, to size limits and budgets from real use.
  // ?aifailures=1(&hours=24): failed AI calls grouped by provider, model,
  // status and error (numbers and ids blanked), with each group's agents and
  // whether a rest was recorded, to see why calls fail.
  if (params.get("aifailures") === "1") {
    const hours = Math.min(168, Math.max(1, Number(params.get("hours")) || 24));
    const since = new Date(Date.now() - hours * 3_600_000).toISOString();
    const { data: calls } = await admin.from("ai_calls").select("agent_key, provider_name, model_id, status, error, latency_ms, created_at").eq("brand_id", brand.id).gte("created_at", since).order("created_at", { ascending: false }).limit(5000);
    type Call = { agent_key: string | null; provider_name: string | null; model_id: string | null; status: string; error: string | null; latency_ms: number | null; created_at: string };
    const rows = (calls ?? []) as Call[];
    const norm = (e: string | null) => (e ?? "").replace(/\[rest [^\]]*\][^|]*\|\s*/g, "").replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "<id>").replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim().slice(0, 160);
    const groups = new Map<string, { n: number; agents: Set<string>; rested: number; last: string; slow: number }>();
    for (const c of rows.filter((r) => r.status !== "ok")) {
      const key = `${c.provider_name}/${c.model_id} | ${c.status} | ${norm(c.error)}`;
      const g = groups.get(key) ?? { n: 0, agents: new Set<string>(), rested: 0, last: c.created_at, slow: 0 };
      g.n += 1;
      g.agents.add(c.agent_key ?? "none");
      if ((c.error ?? "").includes("[rest ")) g.rested += 1;
      if ((c.latency_ms ?? 0) > 60_000) g.slow += 1;
      groups.set(key, g);
    }
    const byProvider = new Map<string, { ok: number; failed: number }>();
    for (const c of rows) {
      const k = c.provider_name ?? "?";
      const e = byProvider.get(k) ?? { ok: 0, failed: 0 };
      if (c.status === "ok") e.ok += 1;
      else e.failed += 1;
      byProvider.set(k, e);
    }
    const byAgent = new Map<string, { ok: number; failed: number }>();
    for (const c of rows) {
      const k = c.agent_key ?? "none";
      const e = byAgent.get(k) ?? { ok: 0, failed: 0 };
      if (c.status === "ok") e.ok += 1;
      else e.failed += 1;
      byAgent.set(k, e);
    }
    // Each provider's setup: switched on, a key saved, models switched on, and
    // whether it may receive personal knowledge (the writer and checkers need it).
    const { data: provs } = await admin.from("ai_providers").select("id, name, enabled, secret_id, allow_personal_data, ai_models(model_id, enabled, tier)").eq("owner_id", brand.created_by);
    const setup = ((provs ?? []) as { name: string; enabled: boolean; secret_id: string | null; allow_personal_data: boolean; ai_models: { model_id: string; enabled: boolean; tier: string }[] }[]).map((p) => ({
      name: p.name,
      on: p.enabled,
      key: Boolean(p.secret_id),
      personalKnowledge: p.allow_personal_data,
      modelsOn: p.ai_models.filter((m) => m.enabled).map((m) => `${m.model_id} (${m.tier})`),
    }));
    return NextResponse.json({
      hours,
      setup,
      calls: rows.length,
      failed: rows.filter((r) => r.status !== "ok").length,
      byProvider: Object.fromEntries(byProvider),
      byAgent: Object.fromEntries(byAgent),
      groups: [...groups.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([k, g]) => ({ what: k, n: g.n, agents: [...g.agents].join(","), restRecorded: g.rested, over60s: g.slow, last: g.last })),
    });
  }

  // ?etagtest=1: uploads a small test file to each S3-compatible storage,
  // reads its size and fingerprint back (no download), compares the
  // fingerprint with the file's MD5, then deletes it. Uploads and this check
  // cost none of the daily free downloads.
  if (params.get("etagtest") === "1") {
    const { loadTargets, credentialsFor } = await import("@/lib/storage");
    const { presignUpload, headObject, deleteObject } = await import("@/lib/storage/s3");
    const { createHash, randomBytes } = await import("node:crypto");
    const out: Record<string, unknown>[] = [];
    for (const t of (await loadTargets(admin, brand.id)).filter((x) => ["backblaze_b2", "cloudflare_r2", "s3_compatible"].includes(x.provider) && x.enabled)) {
      const creds = await credentialsFor(t);
      const key = `system-check/etag-test-${Date.now()}.bin`;
      const body = randomBytes(4096);
      const md5 = createHash("md5").update(body).digest("hex");
      const put = await fetch(await presignUpload(creds, key, "application/octet-stream"), { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body });
      const putEtag = (put.headers.get("etag") ?? "").replace(/"/g, "").toLowerCase();
      const head = put.ok ? await headObject(creds, key) : null;
      await deleteObject(creds, key).catch(() => undefined);
      out.push({ target: t.name, provider: t.provider, uploaded: put.ok, putEtag, putEtagIsMd5: putEtag === md5, headSize: head?.size ?? null, headEtag: head?.etag ?? null, md5 });
    }
    return NextResponse.json({ targets: out });
  }

  // ?footage=1: where the pictures of recent videos came from (scene credits
  // by library), to see whether the stock video keys are being used.
  if (params.get("footage") === "1") {
    const { data: rows } = await admin.from("content_items").select("id, updated_at, scene_plan").not("video_asset_id", "is", null).order("updated_at", { ascending: false }).limit(60);
    const by: Record<string, number> = {};
    let scenes = 0;
    for (const r of (rows ?? []) as { scene_plan: unknown }[]) {
      for (const sc of (Array.isArray(r.scene_plan) ? r.scene_plan : []) as { credit?: unknown; picture?: unknown; visual?: { kind?: unknown } }[]) {
        scenes++;
        const credit = typeof sc.credit === "string" ? sc.credit : "";
        const key = /pixabay/i.test(credit) ? (/^video/i.test(credit) ? "pixabay video" : "pixabay photo") : /pexels/i.test(credit) ? (/^video/i.test(credit) ? "pexels video" : "pexels photo") : /coverr/i.test(credit) ? "coverr video" : /openverse|wikimedia/i.test(credit) ? "free photo archive" : `no credit (${String(sc.picture ?? sc.visual?.kind ?? "other")})`;
        by[key] = (by[key] ?? 0) + 1;
      }
    }
    return NextResponse.json({ videos: (rows ?? []).length, scenes, by, keys: { pixabay: Boolean(process.env.PIXABAY_API_KEY), pexels: Boolean(process.env.PEXELS_API_KEY), coverr: Boolean(process.env.COVERR_API_KEY) } });
  }
  if (params.get("aiusage") === "1") {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { data: calls } = await admin.from("ai_calls").select("agent_key, provider_name, model_id, status, input_tokens, output_tokens, cost_usd, error, created_at").eq("brand_id", brand.id).gte("created_at", since).order("created_at", { ascending: false }).limit(20000);
    type Call = { agent_key: string | null; provider_name: string | null; model_id: string | null; status: string; input_tokens: number | null; output_tokens: number | null; cost_usd: number; error: string | null; created_at: string };
    const rows = (calls ?? []) as Call[];
    const ok = rows.filter((c) => c.status === "ok");
    const perDay = new Map<string, { all: number; ok: number }>();
    for (const c of rows) {
      const day = c.created_at.slice(0, 10);
      const entry = perDay.get(day) ?? { all: 0, ok: 0 };
      entry.all++;
      if (c.status === "ok") entry.ok++;
      perDay.set(day, entry);
    }
    const perAgent = new Map<string, { calls: number; input: number; output: number }>();
    for (const c of ok) {
      const key = c.agent_key ?? "none";
      const entry = perAgent.get(key) ?? { calls: 0, input: 0, output: 0 };
      entry.calls++;
      entry.input += Number(c.input_tokens) || 0;
      entry.output += Number(c.output_tokens) || 0;
      perAgent.set(key, entry);
    }
    const statuses = [...new Set(rows.map((c) => c.status))].map((s) => [s, rows.filter((c) => c.status === s).length]);
    // Where the money goes: per agent and model, calls, average tokens and estimated cost.
    const spend: Record<string, { calls: number; avgIn: number; avgOut: number; usd: number }> = {};
    for (const c of ok) {
      const key = `${c.agent_key ?? "none"} | ${c.provider_name}/${c.model_id}`;
      const e = (spend[key] ??= { calls: 0, avgIn: 0, avgOut: 0, usd: 0 });
      e.avgIn = Math.round((e.avgIn * e.calls + (Number(c.input_tokens) || 0)) / (e.calls + 1));
      e.avgOut = Math.round((e.avgOut * e.calls + (Number(c.output_tokens) || 0)) / (e.calls + 1));
      e.calls++;
      e.usd = Math.round((e.usd + Number(c.cost_usd)) * 100) / 100;
    }
    return NextResponse.json({
      calls: rows.length,
      statuses: Object.fromEntries(statuses),
      spentUsd: rows.reduce((sum, c) => sum + Number(c.cost_usd), 0),
      perDay: Object.fromEntries([...perDay.entries()].sort()),
      perAgent: Object.fromEntries([...perAgent.entries()].map(([k, v]) => [k, { calls: v.calls, avgInput: Math.round(v.input / v.calls), avgOutput: Math.round(v.output / v.calls) }])),
      spend: Object.fromEntries(Object.entries(spend).sort((a, b) => b[1].usd - a[1].usd)),
      recent: rows.slice(0, 25).map((c) => ({ at: c.created_at, agent: c.agent_key, model: `${c.provider_name}/${c.model_id}`, status: c.status, cost: Number(c.cost_usd), error: c.error?.slice(0, 140) ?? null })),
      providers: ((await admin.from("ai_providers").select("name, enabled, allow_personal_data, requests_per_minute, requests_per_day").eq("owner_id", brand.created_by)).data ?? []),
    });
  }

  // ?latency=1: how long one small database read takes from the server, and
  // where the server runs, to see what each click costs.
  if (params.get("latency") === "1") {
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      await admin.from("brands").select("id").eq("id", brand.id).maybeSingle();
      times.push(Math.round(performance.now() - started));
    }
    const authStarted = performance.now();
    await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "" } }).catch(() => null);
    const authMs = Math.round(performance.now() - authStarted);
    return NextResponse.json({ region: process.env.VERCEL_REGION ?? null, dbReadMs: times, authMs });
  }

  // ?askowner=1: for posts that failed review because they need the owner's
  // own experience, works out the questions to ask and tells the owner.
  if (params.get("askowner") === "1") {
    const { askOwnerForDetails } = await import("@/lib/content/owner-questions");
    const { runAgent } = await import("@/lib/ai/gateway");
    const { data: failed } = await admin.from("content_items").select("id, brand_id, title, hook, script").eq("brand_id", brand.id).in("status", ["rejected", "needs_revision"]).limit(40);
    const results: { title: string; questions: number; source: string | null }[] = [];
    for (const post of (failed ?? []) as { id: string; brand_id: string; title: string; hook: string | null; script: string | null }[]) {
      const { data: reviews } = await admin.from("content_reviews").select("attempt, issues").eq("content_id", post.id).order("attempt", { ascending: false }).limit(10);
      const last = (reviews ?? [])[0]?.attempt;
      const issues = ((reviews ?? []) as { attempt: number; issues: unknown }[]).filter((r) => r.attempt === last).flatMap((r) => (Array.isArray(r.issues) ? (r.issues as string[]) : []));
      const asked = await askOwnerForDetails(admin, post, issues, async (input) => {
        const reply = await runAgent({ brandId: brand.id, ownerId: brand.created_by, agentKey: "scriptwriter", task: "owner_questions", input, maxTokens: 600, budgetMs: 60_000 });
        return reply.ok ? reply.text : null;
      }, { redo: params.get("redo") === "1" });
      results.push({ title: post.title, questions: asked?.questions.length ?? 0, source: asked?.source ?? null });
    }
    return NextResponse.json({ checked: results.length, results });
  }

  // ?campaigncolors=1: gives every campaign its own colour (oldest first; a
  // colour chosen by the owner is kept unless another campaign has it).
  if (params.get("campaigncolors") === "1") {
    const { assignDistinctColors } = await import("@/lib/campaigns/types");
    const { data: all } = await admin.from("campaigns").select("id, name, color, status").eq("brand_id", brand.id).order("created_at", { ascending: true });
    const rows = (all ?? []) as { id: string; name: string; color: string | null; status: string }[];
    const colors = assignDistinctColors(rows);
    const changed: { name: string; color: string }[] = [];
    for (const row of rows) {
      const color = colors.get(row.id)!;
      if (color !== row.color) {
        await admin.from("campaigns").update({ color }).eq("id", row.id);
        changed.push({ name: row.name, color });
      }
    }
    return NextResponse.json({ campaigns: rows.length, changed });
  }

  // ?addproviders=gemini,groq,cerebras: adds these free providers for the
  // brand's owner (keys are saved by the owner on each provider's page).
  const addList = params.get("addproviders");
  if (addList) {
    const { PROVIDER_PRESETS } = await import("@/lib/ai/presets");
    const { data: have } = await admin.from("ai_providers").select("name").eq("owner_id", brand.created_by);
    const existing = new Set(((have ?? []) as { name: string }[]).map((p) => p.name));
    const added: string[] = [];
    const skipped: string[] = [];
    for (const id of addList.split(",").map((x) => x.trim()).filter(Boolean)) {
      const preset = PROVIDER_PRESETS.find((p) => p.id === id && id !== "custom");
      if (!preset || existing.has(preset.name)) {
        skipped.push(id);
        continue;
      }
      const { error } = await admin.from("ai_providers").insert({ owner_id: brand.created_by, name: preset.name, base_url: preset.base_url, requests_per_minute: preset.requests_per_minute, requests_per_day: preset.requests_per_day, notes: preset.note, enabled: true, priority: 50 });
      if (error) skipped.push(`${id}: ${error.message}`);
      else added.push(preset.name);
    }
    return NextResponse.json({ added, skipped });
  }

  // ?cleanupplan=1(&days=30): what "Clean up now" would remove, without removing anything.
  if (params.get("cleanupplan") === "1") {
    const { loadCleanupPlan, readCleanupSettings } = await import("@/lib/storage/cleanup");
    const { mbText, parseCleanupSettings } = await import("@/lib/storage/cleanup-core");
    const saved = await readCleanupSettings(admin, brand.id);
    const settings = params.get("days") ? parseCleanupSettings({ auto: saved.auto, publishedDays: Number(params.get("days")) }) : saved;
    const plan = await loadCleanupPlan(admin, brand.id, settings);
    const sum = (g: keyof typeof plan) => ({ files: plan[g].assets.length, size: mbText(plan[g].bytes), posts: plan[g].posts.length, kinds: [...new Set(plan[g].assets.map((a) => a.kind))] });
    return NextResponse.json({ settings, earlier: sum("earlier"), rejected: sum("rejected"), published: sum("published") });
  }

  // ?monthstages=YYYY-MM: how many posts of a month are at each step (as the Posts page counts them).
  if (/^\d{4}-\d{2}$/.test(params.get("monthstages") ?? "")) {
    const m = params.get("monthstages")!;
    const [y, mo] = m.split("-").map(Number);
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const { data: rows } = await admin.from("content_items").select("id, status, format, video_asset_id, render_status, slide_asset_ids, slides_status, proposed_date").eq("brand_id", brand.id).gte("proposed_date", `${m}-01`).lte("proposed_date", `${m}-${String(last).padStart(2, "0")}`).neq("status", "rejected").limit(2000);
    const list = (rows ?? []) as { id: string; status: string; proposed_date: string }[];
    const { data: jobs } = list.length ? await admin.from("publish_jobs").select("content_id, platform, status, scheduled_at, published_at, updated_at").in("content_id", list.map((r) => r.id)) : { data: [] };
    const { postStage } = await import("@/lib/content/stage");
    const jobsOf = new Map<string, unknown[]>();
    for (const j of (jobs ?? []) as { content_id: string }[]) jobsOf.set(j.content_id, [...(jobsOf.get(j.content_id) ?? []), j]);
    const stages: Record<string, number> = {};
    for (const r of list) {
      const st = postStage(r as never, (r.status === "approved" || r.status === "published" ? jobsOf.get(r.id) : undefined) as never);
      stages[st] = (stages[st] ?? 0) + 1;
    }
    return NextResponse.json({ month: m, posts: list.length, stages, firstDay: list.map((r) => r.proposed_date).sort()[0] ?? null, lastDay: list.map((r) => r.proposed_date).sort().at(-1) ?? null });
  }

  // ?push=1: how many devices get alerts (by push service, no addresses), and the last alert pushed.
  if (params.get("push") === "1") {
    const { activeSubscriptions, PUSH_SUB_ACTION, PUSH_SENT_ACTION } = await import("@/lib/push-core");
    const { data: subs } = await admin.from("audit_logs").select("details").eq("brand_id", brand.id).eq("action", PUSH_SUB_ACTION).order("id", { ascending: false }).limit(200);
    const active = activeSubscriptions((subs ?? []) as { details: unknown }[]);
    const { data: sent } = await admin.from("audit_logs").select("created_at").eq("brand_id", brand.id).eq("action", PUSH_SENT_ACTION).order("id", { ascending: false }).limit(1);
    const { count: unreadAlerts } = await admin.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).is("read_at", null).or((await import("@/lib/alerts")).ALERT_FILTER);
    return NextResponse.json({ devices: active.length, services: active.map((s) => new URL(s.endpoint).host), lastPushed: (sent ?? [])[0]?.created_at ?? null, unreadAlerts: unreadAlerts ?? 0 });
  }

  // ?downloads=YYYY-MM-DD: an estimate of what was read from the storage on a
  // (UTC) day, by cause: video builds (voiceover, attached clips/pictures per
  // scene, watermark, music) and publishing (one read per channel, plus the
  // Instagram Story). Browsing in the app is not counted (not recorded).
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.get("downloads") ?? "")) {
    const day = params.get("downloads")!;
    const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString();
    const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
    const { data: builds } = await admin.from("media_assets").select("title, size_bytes").eq("brand_id", brand.id).contains("tags", ["generated-video"]).gte("created_at", `${day}T00:00:00Z`).lt("created_at", next).limit(2000);
    const buildRows = (builds ?? []) as { title: string; size_bytes: number | null }[];
    const ids = buildRows.map((b) => /video-([0-9a-f-]{36})\.mp4/.exec(b.title)?.[1]).filter((x): x is string => Boolean(x));
    const perPost = new Map<string, number>();
    for (const id of ids) perPost.set(id, (perPost.get(id) ?? 0) + 1);
    const postIds = [...perPost.keys()];
    const { data: posts } = postIds.length ? await admin.from("content_items").select("id, voiceover_asset_id, scene_plan").in("id", postIds) : { data: [] };
    const { data: links } = postIds.length ? await admin.from("content_assets").select("content_id, sort_order, media_assets!inner(id, kind, size_bytes)").in("content_id", postIds).in("media_assets.kind", ["image", "video"]).order("sort_order") : { data: [] };
    const { data: kit } = await admin.from("brand_kits").select("watermark_asset_id, watermark_enabled, music_asset_id").eq("brand_id", brand.id).maybeSingle();
    const sizeIds = [...new Set([...((posts ?? []) as { voiceover_asset_id: string | null }[]).map((p) => p.voiceover_asset_id), kit?.watermark_asset_id, kit?.music_asset_id].filter((x): x is string => Boolean(x)))];
    const { data: sized } = sizeIds.length ? await admin.from("media_assets").select("id, size_bytes").in("id", sizeIds) : { data: [] };
    const sizeOf = new Map(((sized ?? []) as { id: string; size_bytes: number | null }[]).map((r) => [r.id, Number(r.size_bytes ?? 0)]));
    const attached = new Map<string, number[]>();
    for (const l of (links ?? []) as { content_id: string; media_assets: { size_bytes: number | null } | { size_bytes: number | null }[] }[]) {
      const m = Array.isArray(l.media_assets) ? l.media_assets[0] : l.media_assets;
      attached.set(l.content_id, [...(attached.get(l.content_id) ?? []), Number(m?.size_bytes ?? 0)]);
    }
    let voice = 0, scenes = 0, marks = 0, music = 0, sceneReads = 0;
    const markSize = kit?.watermark_enabled && kit?.watermark_asset_id ? sizeOf.get(kit.watermark_asset_id) ?? 0 : 0;
    const musicSize = kit?.music_asset_id ? sizeOf.get(kit.music_asset_id) ?? 0 : 0;
    for (const p of (posts ?? []) as { id: string; voiceover_asset_id: string | null; scene_plan: { visual?: { kind?: string } | null }[] | null }[]) {
      const n = perPost.get(p.id) ?? 0;
      voice += n * (p.voiceover_asset_id ? sizeOf.get(p.voiceover_asset_id) ?? 0 : 0);
      const media = attached.get(p.id) ?? [];
      const plan = Array.isArray(p.scene_plan) ? p.scene_plan : [];
      const withMedia = media.length ? plan.filter((s) => s?.visual?.kind !== "board").length : 0;
      let perBuild = 0;
      for (let i = 0; i < withMedia; i++) perBuild += media[i % media.length];
      scenes += n * perBuild;
      sceneReads += n * withMedia;
      marks += n * markSize;
      music += n * musicSize;
    }
    const { data: jobs } = await admin.from("publish_jobs").select("content_id, platform, status").eq("brand_id", brand.id).gte("updated_at", `${day}T00:00:00Z`).lt("updated_at", next).in("status", ["published", "failed"]).limit(2000);
    const jobRows = (jobs ?? []) as { content_id: string; platform: string; status: string }[];
    const { data: videos } = jobRows.length ? await admin.from("content_items").select("id, video_asset_id, voice_seconds").in("id", [...new Set(jobRows.map((j) => j.content_id))]) : { data: [] };
    const vids = (videos ?? []) as { id: string; video_asset_id: string | null; voice_seconds: number | null }[];
    const { data: vsz } = vids.length ? await admin.from("media_assets").select("id, size_bytes").in("id", vids.map((v) => v.video_asset_id).filter((x): x is string => Boolean(x))) : { data: [] };
    const vSize = new Map(((vsz ?? []) as { id: string; size_bytes: number | null }[]).map((r) => [r.id, Number(r.size_bytes ?? 0)]));
    const videoOf = new Map(vids.map((v) => [v.id, { size: v.video_asset_id ? vSize.get(v.video_asset_id) ?? 0 : 0, short: Number(v.voice_seconds ?? 0) <= 60 }]));
    let publishing = 0;
    const byPlatform: Record<string, number> = {};
    for (const j of jobRows) {
      const v = videoOf.get(j.content_id);
      const reads = (v?.size ?? 0) * (j.platform === "instagram" && v?.short ? 2 : 1);
      publishing += reads;
      byPlatform[j.platform] = (byPlatform[j.platform] ?? 0) + reads;
    }
    const total = voice + scenes + marks + music + publishing;
    return NextResponse.json({
      day,
      estimateMb: mb(total),
      videoBuilds: { builds: buildRows.length, posts: postIds.length, voiceoverMb: mb(voice), attachedClipsMb: mb(scenes), attachedClipReads: sceneReads, watermarkMb: mb(marks), musicMb: mb(music) },
      publishing: { channelPosts: jobRows.length, mb: mb(publishing), byPlatformMb: Object.fromEntries(Object.entries(byPlatform).map(([k, v]) => [k, mb(v)])) },
      notCounted: "Videos and pictures opened in the app (Media page tiles, previews), and files read by AI picture descriptions.",
    });
  }

  // ?connections=1: the Connections page's rows.
  if (params.get("connections") === "1") {
    const { readConnections } = await import("@/lib/connections");
    const rows = await readConnections(admin, brand as never);
    return NextResponse.json(rows.map((r) => ({ group: r.group, name: r.name, state: r.state, detail: r.detail.slice(0, 160) })));
  }

  // ?timing=1: where page time goes, measured on the server: the server's
  // region, one database round trip, and each loader the pages wait for.
  if (params.get("timing") === "1") {
    const out: Record<string, number | string> = { region: process.env.VERCEL_REGION ?? "unknown" };
    const time = async (name: string, run: () => Promise<unknown>) => {
      const t = Date.now();
      try {
        await run();
        out[name] = Date.now() - t;
      } catch (error) {
        out[name] = `failed after ${Date.now() - t} ms: ${error instanceof Error ? error.message.slice(0, 80) : "error"}`;
      }
    };
    const trips: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = Date.now();
      await admin.from("brands").select("id").eq("id", brand.id).maybeSingle();
      trips.push(Date.now() - t);
    }
    out.dbRoundTripMs = Math.round(trips.slice(1).reduce((a, b) => a + b, 0) / 4);
    out.dbFirstTripMs = trips[0];
    const owner = { id: brand.id, role: "owner", timezone: brand.timezone };
    const { ALERT_FILTER } = await import("@/lib/alerts");
    await time("layout_alertCount", () => Promise.resolve(admin.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).is("read_at", null).or(ALERT_FILTER)));
    const { readNeedsMe } = await import("@/lib/needs-me");
    await time("layout_needsMe", () => readNeedsMe(admin, owner));
    const { readDashboard } = await import("@/lib/dashboard");
    await time("page_dashboard", () => readDashboard(admin, brand as never, brand.created_by));
    const { readAgenda } = await import("@/lib/content/agenda");
    await time("panel_todayTomorrow", () => readAgenda(admin, brand));
    await time("page_systemCheck", () => runSystemCheck(admin, brand));
    const { readConnections } = await import("@/lib/connections");
    await time("page_connections", () => readConnections(admin, brand as never));
    const { loadCleanupPlan, readCleanupSettings } = await import("@/lib/storage/cleanup");
    await time("page_storage_cleanupPlan", async () => loadCleanupPlan(admin, brand.id, await readCleanupSettings(admin, brand.id)));
    const { readOwnerTodos } = await import("@/lib/owner-todos");
    await time("page_todo", () => readOwnerTodos(admin, brand.id));
    // The parts of Needs me, one by one.
    await time("nm_campaignsOffDates", async () => (await import("@/lib/campaigns/calendar")).campaignsOffDates(admin, brand));
    await time("nm_collabs", async () => (await import("@/lib/social/collab-todo")).openCollabTodos(admin, brand.id));
    await time("nm_keeperComing", async () => {
      const { comingDays, readKeeper } = await import("@/lib/content/keeper");
      await comingDays(admin, { id: brand.id, timezone: brand.timezone ?? null }, await readKeeper(admin, brand.id), 3);
    });
    await time("nm_connectionHealth", async () => {
      const { data } = await admin.from("social_connections").select("id").eq("brand_id", brand.id).eq("enabled", true);
      await (await import("@/lib/social/health")).readHealth(admin, ((data ?? []) as { id: string }[]).map((c) => c.id));
    });
    await time("nm_lastBackup_github", async () => (await import("@/lib/system-check")).lastBackup());
    return NextResponse.json(out);
  }

  // ?rewrite=<title words>: how a post's rewrite will run: by the app's AI,
  // or held for ChatGPT (and why), with the note the writer will get.
  if (params.get("rewrite")) {
    const words = params.get("rewrite")!.slice(0, 80);
    const { data: rows } = await admin.from("content_items").select("id, title, status, format, proposed_date, campaign_id, revision_note, written_by").eq("brand_id", brand.id).ilike("title", `%${words}%`).limit(3);
    const { readWritingMode, claimedIds } = await import("@/lib/content/batch");
    const { readCampaignWriting } = await import("@/lib/campaigns/writing");
    const { holdForBatch } = await import("@/lib/content/batch-core");
    const [mode, claimed, chat] = await Promise.all([readWritingMode(admin, brand.id), claimedIds(admin, brand.id), readCampaignWriting(admin, brand.id)]);
    const today = new Date().toISOString().slice(0, 10);
    const out = [];
    for (const r of (rows ?? []) as { id: string; title: string; status: string; format: string; proposed_date: string | null; campaign_id: string | null; revision_note: string | null; written_by: string | null }[]) {
      const { data: job } = await admin.from("generation_jobs").select("status, last_error, next_attempt_at").eq("content_id", r.id).maybeSingle();
      const chatCampaign = Boolean(r.campaign_id && chat.get(r.campaign_id) === "chat");
      const held = holdForBatch(chatCampaign ? { ...mode, mode: "batch" } : mode, r.proposed_date, today, claimed.has(r.id));
      out.push({ ...r, brandWritingMode: mode, campaignWrittenInChat: chatCampaign, claimedForChatGPT: claimed.has(r.id), rewriteBy: held ? "held for ChatGPT (no AI)" : "the app's AI", job });
    }
    return NextResponse.json(out);
  }

  // ?bucketsize=1: what the storage bucket itself holds under the brand's
  // folder, counting hidden data (deleted files the storage still keeps).
  if (params.get("bucketsize") === "1") {
    const { loadTargets, credentialsFor } = await import("@/lib/storage");
    const { versionSummary } = await import("@/lib/storage/s3");
    const targets = (await loadTargets(admin, brand.id)).filter((t) => ["cloudflare_r2", "backblaze_b2", "s3_compatible"].includes(t.provider) && Boolean(t.bucket));
    const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
    const out = [];
    for (const t of targets) {
      try {
        const v = await versionSummary(await credentialsFor(t), `${brand.id}/`);
        out.push({ target: t.name, provider: t.provider, capacityMb: t.capacity_bytes ? mb(Number(t.capacity_bytes)) : null, inUse: { files: v.current.files, mb: mb(v.current.bytes) }, hidden: { files: v.hidden.files, mb: mb(v.hidden.bytes) }, hiddenExamples: v.hiddenKeys.slice(0, 3).map((k) => k.split("/").slice(1).join("/")), truncated: v.truncated });
      } catch (error) {
        out.push({ target: t.name, provider: t.provider, error: error instanceof Error ? error.message.slice(0, 200) : "could not list" });
      }
    }
    return NextResponse.json({ targets: out });
  }

  // ?storagesize=1: what the stored files weigh: by kind, the app's own files
  // against the owner's uploads, and how much belongs to posts already published
  // (and published more than 30 days ago). Counts and sizes only.
  if (params.get("storagesize") === "1") {
    const { data: assets } = await admin.from("media_assets").select("id, kind, size_bytes, tags, storage_target_id, created_at").eq("brand_id", brand.id).limit(20000);
    const { isSystemMade } = await import("@/lib/media/system-media");
    const rows = (assets ?? []) as { id: string; kind: string; size_bytes: number | null; tags: string[] | null; storage_target_id: string | null; created_at: string }[];
    const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
    const sum = (list: typeof rows) => mb(list.reduce((t, r) => t + Number(r.size_bytes ?? 0), 0));
    const byKind: Record<string, { files: number; mb: number }> = {};
    for (const k of [...new Set(rows.map((r) => r.kind))]) byKind[k] = { files: rows.filter((r) => r.kind === k).length, mb: sum(rows.filter((r) => r.kind === k)) };
    const { data: posts } = await admin.from("content_items").select("id, status, video_asset_id, voiceover_asset_id, slide_asset_ids").eq("brand_id", brand.id).eq("status", "published").limit(5000);
    const pub = (posts ?? []) as { id: string; video_asset_id: string | null; voiceover_asset_id: string | null; slide_asset_ids: string[] | null }[];
    const { data: jobs } = pub.length ? await admin.from("publish_jobs").select("content_id, published_at, updated_at").in("content_id", pub.map((p) => p.id)).eq("status", "published") : { data: [] };
    const lastOut = new Map<string, string>();
    for (const j of (jobs ?? []) as { content_id: string; published_at: string | null; updated_at: string | null }[]) {
      const at = j.published_at ?? j.updated_at ?? "";
      if (at > (lastOut.get(j.content_id) ?? "")) lastOut.set(j.content_id, at);
    }
    const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const idsOf = (p: (typeof pub)[number]) => [p.video_asset_id, p.voiceover_asset_id, ...(p.slide_asset_ids ?? [])].filter((x): x is string => Boolean(x));
    const pubIds = new Set(pub.flatMap(idsOf));
    const oldIds = new Set(pub.filter((p) => (lastOut.get(p.id) ?? "9999") < monthAgo).flatMap(idsOf));
    return NextResponse.json({
      files: rows.length,
      totalMb: sum(rows),
      byKind,
      appMade: { files: rows.filter((r) => isSystemMade(r.tags)).length, mb: sum(rows.filter((r) => isSystemMade(r.tags))) },
      ownerUploads: { files: rows.filter((r) => !isSystemMade(r.tags)).length, mb: sum(rows.filter((r) => !isSystemMade(r.tags))) },
      ofPublishedPosts: { posts: pub.length, files: rows.filter((r) => pubIds.has(r.id)).length, mb: sum(rows.filter((r) => pubIds.has(r.id))) },
      ofPostsPublishedOver30DaysAgo: { files: rows.filter((r) => oldIds.has(r.id)).length, mb: sum(rows.filter((r) => oldIds.has(r.id))) },
      oldestFile: rows.map((r) => r.created_at).sort()[0] ?? null,
      ...(await (async () => {
        // App-made files no post points to any more (an earlier build of a
        // video that was made again), and those of rejected posts.
        const { data: all } = await admin.from("content_items").select("id, status, video_asset_id, voiceover_asset_id, slide_asset_ids, render_status").eq("brand_id", brand.id).limit(5000);
        const items = (all ?? []) as { id: string; status: string; video_asset_id: string | null; voiceover_asset_id: string | null; slide_asset_ids: string[] | null }[];
        const usedBy = new Map<string, string>();
        for (const it of items) for (const id of idsOf(it)) usedBy.set(id, it.status);
        const made = rows.filter((r) => isSystemMade(r.tags) && !(r.tags ?? []).includes("brand-kit"));
        const covers = made.filter((r) => (r.tags ?? []).includes("video-cover"));
        const unused = made.filter((r) => !usedBy.has(r.id) && !(r.tags ?? []).includes("video-cover"));
        const byStatus: Record<string, { files: number; mb: number }> = {};
        for (const st of [...new Set(made.filter((r) => usedBy.has(r.id)).map((r) => usedBy.get(r.id)!))]) {
          const list = made.filter((r) => usedBy.get(r.id) === st);
          byStatus[st] = { files: list.length, mb: sum(list) };
        }
        const unusedVideos = unused.filter((r) => r.kind === "video");
        const ownAudio = rows.filter((r) => r.kind === "audio" && !isSystemMade(r.tags));
        return {
          appMadeInUseByPostStatus: byStatus,
          appMadeNoPostUsesIt: { files: unused.length, mb: sum(unused), videos: unusedVideos.length, videoMb: sum(unusedVideos), biggestMb: mb(Math.max(0, ...unusedVideos.map((r) => Number(r.size_bytes ?? 0)))) },
          covers: { files: covers.length, mb: sum(covers) },
          audioNotTagged: { files: ownAudio.length, mb: sum(ownAudio), usedByAPost: ownAudio.filter((r) => usedBy.has(r.id)).length },
          ownerUploadsUsedByAPost: rows.filter((r) => !isSystemMade(r.tags) && usedBy.has(r.id)).length,
          targets: [...new Set(rows.map((r) => r.storage_target_id ?? "app storage"))].map((t) => ({ target: t, mb: sum(rows.filter((r) => (r.storage_target_id ?? "app storage") === t)) })),
          addedPerDay: [...new Set(rows.map((r) => r.created_at.slice(0, 10)))].sort().map((d) => ({ day: d, mb: sum(rows.filter((r) => r.created_at.startsWith(d))) })),
        };
      })()),
    });
  }

  // ?agenda=1: today's and tomorrow's posts in the order they go out, with times.
  if (params.get("agenda") === "1") {
    const { readAgenda } = await import("@/lib/content/agenda");
    const { timeText } = await import("@/lib/content/post-time");
    const { data: b } = await admin.from("brands").select("timezone").eq("id", brand.id).maybeSingle();
    const a = await readAgenda(admin, { id: brand.id, timezone: (b as { timezone?: string | null } | null)?.timezone ?? null });
    return NextResponse.json({ zone: a.zone, days: a.days.map((d) => ({ day: d.label, posts: d.posts.map((p) => `${timeText(p.time, a.zone) || "no time"} | ${p.stage} | ${p.title.slice(0, 50)} | ${p.channels.map((c) => `${c.platform}:${c.status}`).join(",")}`) })) });
  }

  // ?dashboard=1: the Dashboard's data, read with the server role, to check
  // every query works (counts only).
  if (params.get("dashboard") === "1") {
    const { readDashboard } = await import("@/lib/dashboard");
    const { data: owner } = await admin.from("brands").select("created_by, timezone").eq("id", brand.id).maybeSingle();
    try {
      const d = await readDashboard(admin, { id: brand.id, role: "owner", timezone: (owner as { timezone?: string | null } | null)?.timezone ?? null }, (owner as { created_by: string } | null)?.created_by ?? "");
      return NextResponse.json({
        today: d.today, needsYou: d.needsYou, alerts: d.alerts, week: d.week, published: d.published, reserveReady: d.reserveReady,
        days: d.days.map((x) => `${x.label}: ${x.posts.length}/${x.capacity}`),
        pipeline: d.pipeline.filter((p) => p.count).map((p) => `${p.label} ${p.count}`),
        campaigns: d.campaigns.map((c) => `${c.name.slice(0, 30)}: ${c.published}/${c.total} · ${c.timing} · needs you ${c.needsYou}`),
        mix: d.mix.map((m) => `${m.name}: ${m.actual}% (target ${m.target}%)`),
        production: d.production,
        recent: d.recent.map((r) => `${r.title.slice(0, 40)} · ${r.channels.map((c) => `${c.platform}${c.url ? "+link" : ""}`).join(",")}`),
        setup: d.setup,
      });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
    }
  }

  // ?campaigndates=<campaign id>: its dates, every post's date and status,
  // what the date check finds, and the owner's recent choices.
  const datesFor = params.get("campaigndates");
  if (datesFor && /^[0-9a-f-]{36}$/i.test(datesFor)) {
    const { data: camp } = await admin.from("campaigns").select("id, name, starts_on, ends_on").eq("id", datesFor).maybeSingle();
    if (!camp) return NextResponse.json({ campaign: null });
    const { data: rows } = await admin.from("content_items").select("id, title, status, proposed_date, updated_at").eq("campaign_id", datesFor).order("proposed_date");
    const { campaignDates, CAMPAIGN_KEEP_ACTION, readCapacity } = await import("@/lib/campaigns/calendar");
    const fit = await campaignDates(admin, { id: brand.id }, camp as { id: string; name: string; starts_on: string | null; ends_on: string | null });
    const { capacity, today } = await readCapacity(admin, { id: brand.id });
    const { data: kept } = await admin.from("audit_logs").select("created_at, details").eq("action", CAMPAIGN_KEEP_ACTION).eq("entity_id", datesFor).order("id", { ascending: false }).limit(5);
    const days = [] as string[];
    if (camp.starts_on && camp.ends_on) for (let d = camp.starts_on; d <= camp.ends_on; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) days.push(`${d}: ${capacity(d)} times`);
    return NextResponse.json({
      campaign: camp,
      today,
      capacity: days,
      posts: ((rows ?? []) as { title: string; status: string; proposed_date: string | null; updated_at: string }[]).map((r) => `${r.proposed_date ?? "no date"} ${r.status} (changed ${r.updated_at.slice(0, 16)}): ${r.title.slice(0, 50)}`),
      outside: fit.outside.map((p) => p.date),
      extra: fit.extra.map((p) => p.date),
      after: fit.after,
      kept: (kept ?? []).map((k) => ({ at: (k as { created_at: string }).created_at, ids: ((k as { details: { ids?: unknown[] } }).details?.ids ?? []).length })),
    });
  }

  // ?fillpillars=1: once, every post not yet published that has no pillar
  // gets one (its campaign's, else from its own words); &go=1 saves them.
  if (params.get("fillpillars") === "1") {
    const { fillMissingPillars } = await import("@/lib/content/pillar-fill");
    const result = await fillMissingPillars(admin, { dry: params.get("go") !== "1" });
    const by = new Map<string, number>();
    for (const r of result) by.set(r.pillar ?? "(no clear topic: left without a pillar)", (by.get(r.pillar ?? "(no clear topic: left without a pillar)") ?? 0) + 1);
    return NextResponse.json({ saved: params.get("go") === "1", posts: result.length, byPillar: Object.fromEntries(by), unclear: result.filter((r) => !r.pillar).map((r) => r.title.slice(0, 70)) });
  }

  // ?nopillar=1: posts from today on without a pillar (they get no pillar's
  // collaborators), by campaign and how they were made (idea, evergreen…).
  if (params.get("nopillar") === "1") {
    const { data: rows } = await admin.from("content_items").select("id, title, status, campaign_id, idea_id, proposed_date, created_at").eq("brand_id", brand.id).is("pillar_id", null).neq("status", "rejected").gte("created_at", new Date(Date.now() - 45 * 86_400_000).toISOString()).limit(500);
    const list = (rows ?? []) as { id: string; title: string; status: string; campaign_id: string | null; idea_id: string | null; proposed_date: string | null; created_at: string }[];
    const { data: camps } = await admin.from("campaigns").select("id, name, pillar_id").eq("brand_id", brand.id);
    const campName = new Map(((camps ?? []) as { id: string; name: string; pillar_id: string | null }[]).map((c) => [c.id, `${c.name.slice(0, 40)}${c.pillar_id ? " (has pillar)" : " (no pillar)"}`]));
    const by = new Map<string, number>();
    for (const r of list) {
      const key = `${r.campaign_id ? `campaign: ${campName.get(r.campaign_id) ?? "?"}` : "no campaign"} | ${r.idea_id ? "from an idea" : "no idea"} | ${r.status}`;
      by.set(key, (by.get(key) ?? 0) + 1);
    }
    return NextResponse.json({ total: list.length, groups: Object.fromEntries([...by].sort((a, b) => b[1] - a[1])), sample: list.slice(0, 12).map((r) => `${r.proposed_date ?? "no date"} ${r.status}: ${r.title.slice(0, 60)}`) });
  }

  // ?igcollab=1: for posts that went out on Instagram in the last 2 days, who
  // Instagram lists as collaborators and each invite's status (pending until
  // the invited account accepts). Read only; the token is never shown.
  if (params.get("igcollab") === "1") {
    const { data: conn } = await admin.from("social_connections").select("id").eq("brand_id", brand.id).eq("platform", "instagram").maybeSingle();
    if (!conn) return NextResponse.json({ error: "No Instagram connection" });
    const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
    const { parseTokens } = await import("@/lib/social/core");
    const { instagramHost } = await import("@/lib/social/meta");
    const tokens = parseTokens((secret as string) ?? null);
    if (!tokens) return NextResponse.json({ error: "Instagram needs to be reconnected" });
    const host = instagramHost(tokens.login);
    const { data: jobs } = await admin.from("publish_jobs").select("content_id, external_post_id, updated_at").eq("brand_id", brand.id).eq("platform", "instagram").eq("status", "published").gte("updated_at", new Date(Date.now() - 48 * 3_600_000).toISOString()).limit(20);
    const out = [];
    for (const j of (jobs ?? []) as { content_id: string; external_post_id: string | null; updated_at: string }[]) {
      const { data: item } = await admin.from("content_items").select("title").eq("id", j.content_id).maybeSingle();
      const mediaId = (j.external_post_id ?? "").split(" ")[0];
      if (!/^\d+$/.test(mediaId)) {
        out.push({ title: (item as { title?: string } | null)?.title ?? "", note: "no Instagram media id" });
        continue;
      }
      const res = await fetch(`${host}/${mediaId}/collaborators?fields=id,username,invite_status&access_token=${encodeURIComponent(tokens.accessToken)}`).catch(() => null);
      const body = res ? ((await res.json().catch(() => ({}))) as { data?: { username?: string; invite_status?: string }[]; error?: { message?: string } }) : { error: { message: "unreachable" } };
      out.push({ title: ((item as { title?: string } | null)?.title ?? "").slice(0, 60), at: j.updated_at, collaborators: (body.data ?? []).map((c) => `${c.username ?? "?"}: ${c.invite_status ?? "?"}`), error: body.error?.message?.slice(0, 200) ?? null });
    }
    return NextResponse.json({ posts: out });
  }

  // ?collabcheck=<words of a title>: why a post has (or has not) collaborators:
  // its pillar and parent, each collaborator's scope (names only), the match,
  // and its channel jobs.
  const collabQuery = params.get("collabcheck");
  if (collabQuery) {
    // "today": the posts that went out in the last 24 hours.
    let foundIds: string[] | null = null;
    if (collabQuery === "today") {
      const { data: out } = await admin.from("publish_jobs").select("content_id").eq("brand_id", brand.id).eq("status", "published").gte("updated_at", new Date(Date.now() - 24 * 3_600_000).toISOString()).limit(100);
      foundIds = [...new Set(((out ?? []) as { content_id: string }[]).map((j) => j.content_id))];
    }
    const { data: found } = foundIds
      ? await admin.from("content_items").select("id, title, status, pillar_id, campaign_id, proposed_date, format, render_status, video_asset_id, updated_at").in("id", foundIds.length ? foundIds : ["00000000-0000-0000-0000-000000000000"])
      : await admin.from("content_items").select("id, title, status, pillar_id, campaign_id, proposed_date, format, render_status, video_asset_id, updated_at").eq("brand_id", brand.id).ilike("title", `%${collabQuery.slice(0, 80)}%`).limit(3);
    const { readCollaborators } = await import("@/lib/social/collaborators-server");
    const { collaboratorsFor } = await import("@/lib/social/collaborators");
    const list = await readCollaborators(admin, brand.id);
    const { data: pillarRows } = await admin.from("content_pillars").select("id, name, parent_id").eq("brand_id", brand.id);
    const pillars = (pillarRows ?? []) as { id: string; name: string; parent_id: string | null }[];
    const nameOf = (id: string | null) => pillars.find((p) => p.id === id)?.name ?? null;
    const out = [];
    for (const post of (found ?? []) as { id: string; title: string; status: string; pillar_id: string | null; campaign_id: string | null; proposed_date: string | null; format: string; render_status: string | null; video_asset_id: string | null; updated_at: string }[]) {
      const { data: asset } = post.video_asset_id ? await admin.from("media_assets").select("created_at").eq("id", post.video_asset_id).maybeSingle() : { data: null };
      const parent = pillars.find((p) => p.id === post.pillar_id)?.parent_id ?? null;
      const { data: jobs } = await admin.from("publish_jobs").select("platform, status, error").eq("content_id", post.id);
      out.push({
        title: post.title,
        status: post.status,
        format: post.format,
        date: post.proposed_date,
        pillar: nameOf(post.pillar_id),
        parent: nameOf(parent),
        matched: collaboratorsFor(list, post.pillar_id, parent).map((c) => c.name),
        render: post.render_status,
        // What each channel said when it went out (collaborators accepted, refused…).
        notes: (((await admin.from("notifications").select("title, body").eq("brand_id", brand.id).like("title", "Published to%").like("link", `%${post.id}%`).order("created_at", { ascending: false }).limit(4)).data ?? []) as { title: string; body: string | null }[]).map((n) => `${n.title}: ${(n.body ?? "").replace(/https?:\/\/\S+/g, "<link>").slice(0, 300)}`),
        videoMadeAt: (asset as { created_at?: string } | null)?.created_at ?? null,
        jobs: ((jobs ?? []) as { platform: string; status: string; error: string | null }[]).map((j) => `${j.platform}: ${j.status}${j.error ? ` (${j.error.slice(0, 120)})` : ""}`),
      });
    }
    return NextResponse.json({
      collaborators: list.map((c) => ({ name: c.name, enabled: c.enabled, scope: c.scope, pillars: c.pillarIds.map(nameOf), channels: { instagram: Boolean(c.instagram), facebook: Boolean(c.facebookPageId), youtube: Boolean(c.youtube), linkedin: Boolean(c.linkedin) } })),
      posts: out,
    });
  }

  // ?alerts=1: unread alerts counted by the database filter and by the rule,
  // which must agree (the bell, the menu and the app icon use the filter).
  if (params.get("alerts") === "1") {
    const { ALERT_FILTER, isAlert } = await import("@/lib/alerts");
    const [byFilter, unread] = await Promise.all([
      admin.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).is("read_at", null).or(ALERT_FILTER),
      admin.from("notifications").select("type, severity, title").eq("brand_id", brand.id).is("read_at", null).limit(2000),
    ]);
    const rows = (unread.data ?? []) as { type: string; severity: string; title: string }[];
    const alerts = rows.filter(isAlert);
    return NextResponse.json({ filterCount: byFilter.count, filterError: byFilter.error?.message ?? null, ruleCount: alerts.length, unreadTotal: rows.length, alerts: alerts.slice(0, 15).map((a) => `${a.type}/${a.severity}: ${a.title.slice(0, 80)}`) });
  }

  // ?campaignposts=1: the newest campaign's posts (status, script, search phrases).
  if (params.get("campaignposts") === "1") {
    const { data: camp } = await admin.from("campaigns").select("id, name, created_at").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!camp) return NextResponse.json({ campaign: null });
    const { data: rows } = await admin.from("content_items").select("id, title, status, script, proposed_date").eq("campaign_id", camp.id).order("proposed_date");
    const ids = ((rows ?? []) as { id: string }[]).map((r) => r.id);
    const { data: phraseRows } = ids.length ? await admin.from("audit_logs").select("entity_id").eq("action", "content.visual_phrases").in("entity_id", ids) : { data: [] };
    const withPhrases = new Set(((phraseRows ?? []) as { entity_id: string }[]).map((r) => r.entity_id));
    const { readCampaignWriting } = await import("@/lib/campaigns/writing");
    const writing = (await readCampaignWriting(admin, brand.id)).get(camp.id) ?? "app";
    return NextResponse.json({ campaign: camp.name, writing, posts: ((rows ?? []) as { id: string; title: string; status: string; script: string | null; proposed_date: string | null }[]).map((r) => ({ date: r.proposed_date, status: r.status, script: Boolean((r.script ?? "").trim()), phrases: withPhrases.has(r.id), title: r.title.slice(0, 60) })) });
  }

  // ?pillars=1: the brand's pillars as saved, each main pillar with its sub-pillars.
  if (params.get("pillars") === "1") {
    const { data } = await admin.from("content_pillars").select("id, name, parent_id, status, sort_order").eq("brand_id", brand.id).order("sort_order");
    const rows = (data ?? []) as { id: string; name: string; parent_id: string | null; status: string; sort_order: number }[];
    const tree = rows.filter((r) => !r.parent_id).map((top) => ({ name: top.name, status: top.status, subs: rows.filter((r) => r.parent_id === top.id).map((r) => `${r.name} (${r.status})`) }));
    return NextResponse.json({ tree, orphans: rows.filter((r) => r.parent_id && !rows.some((t) => t.id === r.parent_id)).map((r) => r.name) });
  }

  // ?rebalance=1 (&go=1 to save): crowded days of the shared calendar, and
  // the moves that even them out (posts per day before and after).
  if (params.get("rebalance") === "1") {
    const { rebalanceCalendar, readCapacity } = await import("@/lib/campaigns/calendar");
    const go = params.get("go") === "1";
    const moves = await rebalanceCalendar(admin, brand, 200, !go);
    const { capacity, today } = await readCapacity(admin, brand);
    const { data: rows } = await admin.from("content_items").select("proposed_date").eq("brand_id", brand.id).gte("proposed_date", today).neq("status", "rejected").limit(5000);
    const perDay: Record<string, { posts: number; capacity: number }> = {};
    for (const r of (rows ?? []) as { proposed_date: string }[]) perDay[r.proposed_date] = { posts: (perDay[r.proposed_date]?.posts ?? 0) + 1, capacity: capacity(r.proposed_date) };
    const crowded = Object.fromEntries(Object.entries(perDay).filter(([, v]) => v.posts > v.capacity).sort());
    return NextResponse.json({ saved: go, moves, crowded });
  }

  // ?respread=<campaign id>&start=YYYY-MM-DD&end=YYYY-MM-DD: sets a
  // campaign's dates and moves its posts not approved yet onto them.
  const respread = params.get("respread");
  if (respread && /^[0-9a-f-]{36}$/i.test(respread)) {
    const start = params.get("start");
    const end = params.get("end");
    if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return NextResponse.json({ error: "Give start and end as YYYY-MM-DD, end not before start." }, { status: 400 });
    const { data: campaign } = await admin.from("campaigns").update({ starts_on: start, ends_on: end }).eq("id", respread).eq("brand_id", brand.id).select("name").maybeSingle();
    if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    const { respreadCampaignPosts } = await import("@/lib/campaigns/respread");
    const moved = await respreadCampaignPosts(admin, brand.id, respread, { start, end });
    const { data: dated } = await admin.from("content_items").select("proposed_date").eq("campaign_id", respread).not("status", "in", "(rejected)");
    const perDay: Record<string, number> = {};
    for (const row of (dated ?? []) as { proposed_date: string | null }[]) if (row.proposed_date) perDay[row.proposed_date] = (perDay[row.proposed_date] ?? 0) + 1;
    return NextResponse.json({ campaign: campaign.name, moved, perDay });
  }

  // ?queue=1: the writing queue: how many posts wait and why, what the last
  // hours of AI calls looked like, and how long a written post took.
  if (params.get("queue") === "1") {
    const since = new Date(Date.now() - 12 * 3_600_000).toISOString();
    const [jobsR, callsR, beatsR, providersR] = await Promise.all([
      admin.from("generation_jobs").select("status, attempts, next_attempt_at, last_error, updated_at, content_id").eq("brand_id", brand.id).limit(1000),
      admin.from("ai_calls").select("provider_name, model_id, agent_key, status, latency_ms, error, created_at").eq("brand_id", brand.id).gte("created_at", since).order("created_at", { ascending: false }).limit(3000),
      admin.from("audit_logs").select("details, created_at").eq("action", "system.heartbeat").order("id", { ascending: false }).limit(20),
      admin.from("ai_providers").select("name, enabled, requests_per_minute, requests_per_day").eq("owner_id", brand.created_by),
    ]);
    type Job = { status: string; attempts: number; next_attempt_at: string; last_error: string | null; updated_at: string };
    const jobs = (jobsR.data ?? []) as Job[];
    const byStatus: Record<string, number> = {};
    for (const j of jobs) byStatus[j.status] = (byStatus[j.status] ?? 0) + 1;
    const reasons: Record<string, number> = {};
    for (const j of jobs.filter((x) => x.status === "waiting" || x.status === "failed")) {
      const reason = (j.last_error ?? "none").replace(/[0-9a-f-]{36}/g, "…").slice(0, 160);
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    }
    const due = jobs.filter((j) => (j.status === "queued" || j.status === "waiting") && j.next_attempt_at <= new Date().toISOString()).length;
    type Call = { provider_name: string; model_id: string; agent_key: string; status: string; latency_ms: number | null; error: string | null; created_at: string };
    const calls = (callsR.data ?? []) as Call[];
    const perModel: Record<string, { ok: number; error: number; rate_limited: number; avgMs: number }> = {};
    for (const c of calls) {
      const key = `${c.provider_name}/${c.model_id}`;
      const m = (perModel[key] ??= { ok: 0, error: 0, rate_limited: 0, avgMs: 0 });
      if (c.status === "ok") {
        m.avgMs = Math.round((m.avgMs * m.ok + (c.latency_ms ?? 0)) / (m.ok + 1));
        m.ok++;
      } else if (c.status === "rate_limited") m.rate_limited++;
      else m.error++;
    }
    const perHour: Record<string, number> = {};
    for (const c of calls) if (c.status === "ok") perHour[c.created_at.slice(0, 13)] = (perHour[c.created_at.slice(0, 13)] ?? 0) + 1;
    const doneHours: Record<string, number> = {};
    for (const j of jobs.filter((x) => x.status === "done" && x.updated_at >= since)) doneHours[j.updated_at.slice(0, 13)] = (doneHours[j.updated_at.slice(0, 13)] ?? 0) + 1;
    return NextResponse.json({
      jobs: byStatus,
      dueNow: due,
      reasons,
      postsFinishedPerHour: doneHours,
      okCallsPerHour: perHour,
      perModel,
      lastErrors: calls.filter((c) => c.status !== "ok").slice(0, 8).map((c) => `${c.created_at.slice(11, 19)} ${c.provider_name}/${c.model_id}: ${(c.error ?? "").slice(0, 120)}`),
      providers: providersR.data,
      heartbeats: ((beatsR.data ?? []) as { details: unknown; created_at: string }[]).slice(0, 8).map((b) => `${b.created_at.slice(5, 16)} ${JSON.stringify(b.details).slice(0, 80)}`),
    });
  }

  // ?needsme=1: what the owner's "Needs me" page lists, in numbers.
  if (params.get("needsme") === "1") {
    const { readNeedsMe } = await import("@/lib/needs-me");
    const needs = await readNeedsMe(admin, { id: brand.id, role: "owner", timezone: brand.timezone });
    return NextResponse.json({
      total: needs.total,
      answer: needs.answer.map((p) => `${p.title} (${p.questions.questions.length} questions)`),
      // &detail=1: a few posts' questions with their suggested answers, to check them.
      ...(params.get("detail") === "1"
        ? {
            sample: needs.answer.slice(0, 8).map((p) => ({ title: p.title, qa: p.questions.questions.map((q, i) => `${q} => ${p.questions.suggestions?.[i] ?? ""}`) })),
            // Every question still without a suggestion, across all posts.
            blanks: needs.answer.flatMap((p) => p.questions.questions.filter((_, i) => !p.questions.suggestions?.[i]).map((q) => `${p.title.slice(0, 50)} | ${q.slice(0, 140)}`)),
            answers: needs.answer.reduce((n, p) => n + p.questions.questions.length, 0),
          }
        : {}),
      schedule: needs.schedule.map((p) => `${p.title} [${p.output}]`),
      building: needs.building.map((p) => `${p.title} [${p.output}]`),
      buildFailed: needs.buildFailed.map((p) => `${p.title} [${p.reason}]`),
      approve: needs.approve.length,
      edit: needs.edit.length,
      suggestions: needs.suggestions.length,
      channels: needs.channels.map((c) => c.title),
      knowledgeToConfirm: needs.knowledgeToConfirm,
      knowledgeToRefresh: needs.knowledgeToRefresh,
      constitution: needs.constitution,
      // Every other kind the menu's number counts.
      setup: needs.setup.map((t) => (t as { title?: string }).title ?? JSON.stringify(t).slice(0, 80)),
      collabs: needs.collabs.length,
      offDates: needs.offDates.length,
      rewrites: needs.rewrites.length,
      scripts: needs.scripts,
    });
  }

  // ?suggestanswers=1: drafts suggested answers for every open owner
  // question that has none (a few at a time, within this request's time).
  if (params.get("suggestanswers") === "1") {
    const { fillMissingSuggestions } = await import("@/lib/content/owner-questions");
    const result = await fillMissingSuggestions(admin, { limit: 40, deadline: Date.now() + 230_000, atOnce: 4, blanks: params.get("blanks") === "1", all: params.get("all") === "1", skip: new Set((params.get("skip") ?? "").split(",").filter(Boolean)) });
    return NextResponse.json(result);
  }

  // ?requeuehigh=1: posts that scored 85 or more but were held back (before
  // the fact-check accepted general knowledge, a plain explanation with no
  // source blocked them). Lists them; with &go=1 queues them to be written
  // again under the current rules. Posts waiting for the owner's answers stay.
  if (params.get("requeuehigh") === "1") {
    // &all=1: every post the review held back (not one the owner rejected), at any score.
    const all = params.get("all") === "1";
    let heldQuery = admin.from("content_items").select("id, title, status, quality_score, rejection_reason").eq("brand_id", brand.id).in("status", ["rejected", "needs_revision"]).limit(200);
    if (!all) heldQuery = heldQuery.gte("quality_score", 85);
    const { data: held } = await heldQuery;
    const rows = ((held ?? []) as { id: string; title: string; status: string; quality_score: number; rejection_reason: string | null }[]).filter(
      (r) => r.status === "needs_revision" || !r.rejection_reason || /did not pass quality review/i.test(r.rejection_reason),
    );
    const { data: asked } = rows.length ? await admin.from("audit_logs").select("entity_id, details").eq("brand_id", brand.id).eq("action", "content.owner_questions").in("entity_id", rows.map((r) => r.id)).order("id", { ascending: false }) : { data: [] };
    const open = new Set<string>();
    const seen = new Set<string>();
    for (const row of (asked ?? []) as { entity_id: string; details: { answered?: boolean } | null }[]) {
      if (seen.has(row.entity_id)) continue;
      seen.add(row.entity_id);
      if (row.details && row.details.answered !== true) open.add(row.entity_id);
    }
    const pick = rows.filter((r) => !open.has(r.id));
    if (params.get("go") === "1" && pick.length > 0) {
      const { enqueue } = await import("@/lib/content/queue");
      await enqueue(admin, brand.id, pick.map((r) => r.id));
    }
    return NextResponse.json({ queued: params.get("go") === "1", posts: pick.map((r) => `${r.quality_score} ${r.status} ${r.title}`), waitingForOwner: rows.length - pick.length });
  }

  // ?embedknowledge=1: makes meaning fingerprints now (&force=1 even when
  // meaning search is not switched on), and reports progress.
  if (params.get("embedknowledge") === "1") {
    const { embedFacts, vectorsInstalled } = await import("@/lib/knowledge/vectors");
    const installed = await vectorsInstalled(admin);
    const result = installed ? await embedFacts(admin, { deadline: Date.now() + 240_000, brandIds: [brand.id], force: params.get("force") === "1" }) : { embedded: 0, note: "Migration 0032 not run yet." };
    const total = (await admin.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("verified", true)).count ?? 0;
    const done = installed ? ((await admin.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("verified", true).not("embedded_at", "is", null)).count ?? 0) : 0;
    return NextResponse.json({ installed, ...result, facts: total, withFingerprint: done });
  }

  // ?knowledge=1: the brand's facts now (title and the start of each), to check them.
  if (params.get("knowledge") === "1") {
    const { data: facts } = await admin.from("personal_knowledge").select("id, title, body, verified, tags, created_at").eq("brand_id", brand.id).order("created_at", { ascending: true }).limit(3000);
    return NextResponse.json({ count: (facts ?? []).length, facts: ((facts ?? []) as { title: string; body: string; verified: boolean; tags: string[] | null }[]).map((f) => `${f.verified ? "" : "(unconfirmed) "}${f.title} :: ${f.body.slice(0, 400)}`) });
  }

  // ?mergelog=1: every automatic merge of facts recorded, with what went into what.
  if (params.get("mergelog") === "1") {
    const { data: logs } = await admin.from("audit_logs").select("details, created_at").eq("brand_id", brand.id).eq("action", "knowledge.merged").order("id", { ascending: true }).limit(50);
    return NextResponse.json({ runs: (logs ?? []).length, merges: ((logs ?? []) as { details: { merged?: { into: string; from: string[] }[] } | null; created_at: string }[]).flatMap((l) => (l.details?.merged ?? []).map((m) => ({ at: l.created_at.slice(11, 19), into: m.into, from: m.from }))) });
  }

  // ?brandwords=1&avoid=a,b&prefer=c,d: adds words to the Brand Kit's "never
  // use" and "like to use" lists, and lists the posts not yet published that
  // use an avoided word; with &rewrite=1 those not approved are rewritten.
  if (params.get("brandwords") === "1") {
    const split = (v: string | null) => (v ?? "").split(",").map((w) => w.trim()).filter((w) => w.length >= 2 && w.length <= 60);
    const avoid = split(params.get("avoid"));
    const prefer = split(params.get("prefer"));
    const { data: kit } = await admin.from("brand_kits").select("brand_id, identity").eq("brand_id", brand.id).maybeSingle();
    if (!kit) return NextResponse.json({ error: "No Brand Kit" }, { status: 404 });
    const identity = ((kit as { identity?: Record<string, unknown> | null }).identity ?? {}) as Record<string, unknown>;
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const nextAvoid = [...new Set([...list(identity.avoidWords), ...avoid])];
    const nextPrefer = [...new Set([...list(identity.preferredWords), ...prefer])];
    // &swaps=AI chatbot/chatbot=>AI agent;old=>new: "always say it this way" rules.
    const { parseWordSwaps } = await import("@/lib/brand-kit/identity");
    const nextSwaps = parseWordSwaps([...parseWordSwaps(identity.wordSwaps), ...parseWordSwaps((params.get("swaps") ?? "").split(";").join("\n"))]);
    await admin.from("brand_kits").update({ identity: { ...identity, avoidWords: nextAvoid, preferredWords: nextPrefer, wordSwaps: nextSwaps } }).eq("brand_id", brand.id);
    const { data: posts } = await admin.from("content_items").select("id, title, status, hook, script, caption").eq("brand_id", brand.id).neq("status", "published").limit(1000);
    const words = nextAvoid.map((w) => w.toLowerCase());
    const using = ((posts ?? []) as { id: string; title: string; status: string; hook: string | null; script: string | null; caption: string | null }[]).filter((p) => {
      const text = `${p.title} ${p.hook ?? ""} ${p.script ?? ""} ${p.caption ?? ""}`.toLowerCase();
      return avoid.some((w) => new RegExp(`\\b${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text)) && words.length > 0;
    });
    // &approved=1 also rewrites approved posts the owner asked to change: each
    // goes back for approval and its waiting channels are cancelled (a post
    // already out on a channel is left alone and listed).
    const withApproved = params.get("approved") === "1";
    const { data: outJobs } = await admin.from("publish_jobs").select("content_id").in("content_id", using.map((p) => p.id)).eq("status", "published");
    const partlyOut = new Set(((outJobs ?? []) as { content_id: string }[]).map((j) => j.content_id));
    const rewrite = using.filter((p) => (p.status !== "approved" || withApproved) && !partlyOut.has(p.id));
    if (withApproved && params.get("rewrite") === "1") {
      const reopen = rewrite.filter((p) => p.status === "approved").map((p) => p.id);
      if (reopen.length > 0) {
        await admin.from("content_items").update({ status: "ready_for_approval" }).in("id", reopen).eq("status", "approved");
        await admin.from("publish_jobs").update({ status: "canceled", error: "Sent back to be rewritten." }).in("content_id", reopen).eq("status", "queued");
      }
    }
    if (params.get("rewrite") === "1" && rewrite.length > 0) {
      const note = `Use the brand's words: never ${avoid.map((w) => `“${w}”`).join(" or ")}${prefer.length ? `; say ${prefer.map((w) => `“${w}”`).join(" or ")} instead` : ""}, in the title too (give a new title in the "title" field if the current one uses it). Keep everything else.`;
      for (const p of rewrite) await admin.from("content_items").update({ revision_note: note, render_status: "none" }).eq("id", p.id);
      const { enqueue } = await import("@/lib/content/queue");
      await enqueue(admin, brand.id, rewrite.map((p) => p.id));
    }
    return NextResponse.json({ avoidWords: nextAvoid, preferredWords: nextPrefer, wordSwaps: nextSwaps, postsUsingThem: using.length, rewritten: params.get("rewrite") === "1" ? rewrite.length : 0, approvedUsingThem: using.filter((p) => p.status === "approved").map((p) => p.title), alreadyOutSomewhere: using.filter((p) => partlyOut.has(p.id)).map((p) => p.title), rewrittenTitles: params.get("rewrite") === "1" ? rewrite.map((p) => p.title) : [] });
  }

  // ?schedulegrid=1: the posting schedule and every post waiting to publish,
  // day by day, with the posting times shared by more than one post.
  if (params.get("schedulegrid") === "1") {
    const { brandSchedule } = await import("@/lib/social/queue-publishing");
    const { dateInZone, formatInZone } = await import("@/lib/content/posting-schedule");
    const schedule = await brandSchedule(admin, brand.id, brand.timezone);
    const { data: jobs } = await admin.from("publish_jobs").select("content_id, platform, scheduled_at").eq("brand_id", brand.id).eq("status", "queued").order("scheduled_at").limit(1000);
    const rows = (jobs ?? []) as { content_id: string; platform: string; scheduled_at: string }[];
    const ids = [...new Set(rows.map((r) => r.content_id))];
    const { data: posts } = ids.length ? await admin.from("content_items").select("id, title").in("id", ids) : { data: [] };
    const titleOf = new Map(((posts ?? []) as { id: string; title: string }[]).map((p) => [p.id, p.title]));
    const byPost = new Map<string, { at: string; platforms: string[] }>();
    for (const r of rows) {
      const cur = byPost.get(r.content_id);
      if (cur) cur.platforms.push(r.platform);
      else byPost.set(r.content_id, { at: r.scheduled_at, platforms: [r.platform] });
    }
    const days: Record<string, string[]> = {};
    const timeUse = new Map<string, number>();
    for (const [id, p] of byPost) {
      const day = dateInZone(new Date(p.at), schedule.timezone);
      (days[day] ??= []).push(`${formatInZone(new Date(p.at), schedule.timezone)} · ${(titleOf.get(id) ?? id).slice(0, 60)} (${p.platforms.join(", ")})`);
      timeUse.set(p.at.slice(0, 16), (timeUse.get(p.at.slice(0, 16)) ?? 0) + 1);
    }
    return NextResponse.json({ timezone: schedule.timezone, days: schedule.days, weekdayTimes: schedule.weekdayTimes, weekendTimes: schedule.weekendTimes, posts: byPost.size, shared: [...timeUse].filter(([, n]) => n > 1).map(([at, n]) => `${at} × ${n}`), byDay: days });
  }

  // ?rerender=approved|ready[&cut=1]&go=1: builds the finished videos of these posts
  // again (same voice, same media), so they get the current cover and title
  // card. Approved posts first, as they publish soonest. Carousels (whose
  // first slide is the cover) and posts cut from the owner's footage are left.
  const rerender = params.get("rerender");
  if (rerender === "approved" || rerender === "ready") {
    const statuses = rerender === "approved" ? ["approved"] : ["ready_for_approval"];
    const { data: rows } = await admin.from("content_items").select("id, title, format, scene_plan, video_asset_id").eq("brand_id", brand.id).in("status", statuses).eq("render_status", "ready").not("video_asset_id", "is", null).not("voiceover_asset_id", "is", null).limit(300);
    // &lists=1: only videos with a list board (steps or a flow), to be drawn
    // again one point at a time, as the voice says each one.
    const hasList = (plan: unknown) => Array.isArray(plan) && plan.some((s) => { const v = (s as { visual?: { kind?: string; board?: { type?: string } } } | null)?.visual; return v?.kind === "board" && (v.board?.type === "steps" || v.board?.type === "flow"); });
    let videos = ((rows ?? []) as { id: string; title: string; format: string | null; scene_plan: unknown; video_asset_id: string | null }[]).filter((r) => !["carousel", "image"].includes(String(r.format ?? "")));
    // &before=<ISO time>: only videos whose current file was made before then
    // (made by older code), so videos already rebuilt are not made again.
    const before = params.get("before");
    if (before && !Number.isNaN(Date.parse(before)) && videos.length) {
      const { data: assets } = await admin.from("media_assets").select("id, created_at").in("id", videos.map((v) => v.video_asset_id).filter((x): x is string => Boolean(x)));
      const madeAt = new Map(((assets ?? []) as { id: string; created_at: string }[]).map((a) => [a.id, a.created_at]));
      videos = videos.filter((v) => v.video_asset_id && (madeAt.get(v.video_asset_id) ?? "") < new Date(before).toISOString());
    }
    // &oldcover=1: videos made before cover words were written for the topic
    // (no cover line recorded), whose cover may show a cut-off title.
    // With both &lists=1 and &oldcover=1, a video matching either is taken.
    const { COVER_LINE_ACTION } = await import("@/lib/media/cover-line");
    const { data: coverRows } = params.get("oldcover") === "1" && videos.length ? await admin.from("audit_logs").select("entity_id").eq("action", COVER_LINE_ACTION).in("entity_id", videos.map((v) => v.id)).limit(5000) : { data: [] };
    const hasCover = new Set(((coverRows ?? []) as { entity_id: string }[]).map((r) => r.entity_id));
    // &compare=1: videos with a comparison board (A vs B).
    const hasCompare = (plan: unknown) => Array.isArray(plan) && plan.some((s) => { const v = (s as { visual?: { kind?: string; board?: { type?: string } } } | null)?.visual; return v?.kind === "board" && v.board?.type === "compare"; });
    const wantCompare = params.get("compare") === "1";
    const wantLists = params.get("lists") === "1";
    const wantOld = params.get("oldcover") === "1";
    const candidates = videos.filter((r) => (!wantLists && !wantOld && !wantCompare) || (wantLists && hasList(r.scene_plan)) || (wantOld && !hasCover.has(r.id)) || (wantCompare && hasCompare(r.scene_plan)));
    const { data: footage } = candidates.length ? await admin.from("content_assets").select("content_id").in("content_id", candidates.map((c) => c.id)).eq("role", "footage") : { data: [] };
    const fromFootage = new Set(((footage ?? []) as { content_id: string }[]).map((f) => f.content_id));
    // &cut=1: only posts whose title was too long for the cover, so the old
    // cover shows a cut-off line ("Four questions to ask before accepting").
    const cut = (t: string) => {
      const line = t.replace(/\s+/g, " ").trim().replace(/[.:;,]+$/, "");
      return line.split(" ").length > 8 || line.length > 48;
    };
    const pick = candidates.filter((c) => !fromFootage.has(c.id) && (params.get("cut") !== "1" || cut(c.title ?? "")));
    if (params.get("go") === "1" && pick.length > 0) {
      for (const c of pick) await admin.from("content_items").update({ render_status: "voiced", render_error: null }).eq("id", c.id).eq("render_status", "ready");
      const { startRenderWorker } = await import("@/lib/worker-dispatch");
      await startRenderWorker({ now: true });
    }
    return NextResponse.json({ posts: pick.length, started: params.get("go") === "1", titles: pick.map((c) => c.title) });
  }

  // ?movetob2=1: the files still kept in Supabase Storage, and the storage
  // target they would move to; &go=1 moves them (copied, record updated, then
  // removed from Supabase; a file that fails stays where it was).
  if (params.get("movetob2") === "1") {
    const { moveSupabaseFilesToTarget } = await import("@/lib/storage/move-to-target");
    const result = await moveSupabaseFilesToTarget(admin, brand.id, { go: params.get("go") === "1", limit: 100, deadlineMs: 240_000 });
    return NextResponse.json({ target: result.target, moved: result.moved.length, movedMB: Math.round(result.moved.reduce((s, m) => s + m.bytes, 0) / 1e4) / 100, failed: result.failed, stillInSupabase: result.left });
  }

  // ?storagemap=1: where the brand's files are kept: per storage target
  // (and Supabase Storage), how many files of each kind and how much space.
  if (params.get("storagemap") === "1") {
    const { data: targets } = await admin.from("storage_targets").select("id, provider, name, enabled, capacity_bytes, priority").eq("brand_id", brand.id);
    const where = new Map<string, { place: string; enabled: boolean | null; capacityGB: number | null; files: number; GB: number; kinds: Record<string, number>; oldest: string | null; newest: string | null; newestTitles: string[] }>();
    where.set("supabase", { place: "Supabase Storage", enabled: null, capacityGB: null, files: 0, GB: 0, kinds: {}, oldest: null, newest: null, newestTitles: [] });
    for (const t of (targets ?? []) as { id: string; provider: string; name: string; enabled: boolean; capacity_bytes: number }[]) {
      where.set(t.id, { place: `${t.provider}: ${t.name}`, enabled: t.enabled, capacityGB: Math.round((Number(t.capacity_bytes) / 1e9) * 100) / 100, files: 0, GB: 0, kinds: {}, oldest: null, newest: null, newestTitles: [] });
    }
    for (let from = 0; from < 20_000; from += 1000) {
      const { data: rows } = await admin.from("media_assets").select("storage_target_id, kind, size_bytes, created_at, title").eq("brand_id", brand.id).order("created_at", { ascending: true }).range(from, from + 999);
      const list = (rows ?? []) as { storage_target_id: string | null; kind: string; size_bytes: number | null; created_at: string; title: string }[];
      for (const r of list) {
        const slot = where.get(r.storage_target_id ?? "supabase") ?? where.get("supabase")!;
        slot.oldest ??= r.created_at;
        slot.newest = r.created_at;
        slot.newestTitles = [...slot.newestTitles, `${r.created_at.slice(0, 16)} ${r.kind} ${r.title}`.slice(0, 90)].slice(-6);
        slot.files += 1;
        slot.GB += Number(r.size_bytes ?? 0) / 1e9;
        slot.kinds[r.kind] = (slot.kinds[r.kind] ?? 0) + 1;
      }
      if (list.length < 1000) break;
    }
    return NextResponse.json({ places: [...where.values()].map((w) => ({ ...w, GB: Math.round(w.GB * 1000) / 1000 })) });
  }

  // ?setvoices=<English voice key>,<Hindi voice key>&go=1: saves the voices
  // chosen for English and Hindi posts (as Settings → Voice does).
  const setVoices = params.get("setvoices");
  if (setVoices) {
    const [en, hi] = setVoices.split(",").map((v) => v.trim());
    const { isBuiltInVoice } = await import("@/lib/media/builtin-voices");
    if (!isBuiltInVoice(en, "English") || !isBuiltInVoice(hi, "Hindi")) return NextResponse.json({ error: "Unknown voice key" }, { status: 400 });
    const { parseIdentity } = await import("@/lib/brand-kit/identity");
    const { data: kitRow } = await admin.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle();
    const raw = ((kitRow as { identity?: unknown } | null)?.identity ?? {}) as Record<string, unknown>;
    if (params.get("go") === "1") {
      const { error } = await admin.from("brand_kits").update({ identity: parseIdentity({ ...raw, builtInVoice: en, builtInVoiceHindi: hi }) }).eq("brand_id", brand.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ before: { english: raw.builtInVoice ?? null, hindi: raw.builtInVoiceHindi ?? null }, saved: params.get("go") === "1" ? { english: en, hindi: hi } : null });
  }

  // ?visualrules=1: the Brand Kit's strict visual rules as saved; with
  // &rules=<text>&terms=<words, comma-separated>&go=1 they are saved (the
  // same as Brand Kit → Visual rules). &scan=1 lists unpublished posts whose
  // scene searches or credits, and library files whose descriptions, touch a
  // blocked word; &rebuild=1 then builds those posts' videos again.
  if (params.get("visualrules") === "1") {
    const { parseIdentity } = await import("@/lib/brand-kit/identity");
    const { blockedTerm, visualTerms } = await import("@/lib/media/visual-rules");
    const { data: kitRow } = await admin.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle();
    const raw = ((kitRow as { identity?: unknown } | null)?.identity ?? {}) as Record<string, unknown>;
    if (params.get("go") === "1" && (params.get("rules") !== null || params.get("terms") !== null)) {
      const next = { ...raw, ...(params.get("rules") !== null ? { visualRules: params.get("rules") } : {}), ...(params.get("terms") !== null ? { blockedVisuals: visualTerms(params.get("terms")) } : {}) };
      const { error } = await admin.from("brand_kits").update({ identity: parseIdentity(next) }).eq("brand_id", brand.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const { data: saved } = await admin.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle();
    const identity = parseIdentity((saved as { identity?: unknown } | null)?.identity);
    const out: Record<string, unknown> = { rules: identity.visualRules, terms: identity.blockedVisuals };
    if (params.get("scan") === "1") {
      const terms = identity.blockedVisuals;
      const { data: posts } = await admin.from("content_items").select("id, title, status, render_status, scene_plan").eq("brand_id", brand.id).neq("status", "published").not("video_asset_id", "is", null).limit(500);
      const hits = ((posts ?? []) as { id: string; title: string; status: string; render_status: string | null; scene_plan: unknown }[]).flatMap((p) => {
        const scenes = (Array.isArray(p.scene_plan) ? p.scene_plan : []) as { visual?: { query?: unknown }; credit?: unknown; query?: unknown }[];
        const text = scenes.map((sc) => `${String(sc.visual?.query ?? "")} ${String(sc.query ?? "")} ${String(sc.credit ?? "")}`).join(" | ");
        const term = blockedTerm(text, terms);
        return term ? [{ id: p.id, title: p.title, status: p.status, render: p.render_status, term }] : [];
      });
      const { data: files } = await admin.from("media_assets").select("id, title, description, tags").eq("brand_id", brand.id).limit(2000);
      const fileHits = ((files ?? []) as { id: string; title: string; description: string | null; tags: string[] | null }[]).flatMap((f) => {
        const term = blockedTerm(`${f.title} ${f.description ?? ""} ${(f.tags ?? []).join(" ")}`, terms);
        return term ? [{ id: f.id, title: f.title, term }] : [];
      });
      if (params.get("rebuild") === "1") {
        for (const h of hits) await admin.from("content_items").update({ render_status: "voiced", render_error: null }).eq("id", h.id).in("render_status", ["ready", "failed"]);
      }
      out.posts = hits;
      out.files = fileHits;
    }
    return NextResponse.json(out);
  }

  // ?storagewait=1&go=1: videos that failed today because the file storage
  // refused downloads (an old "asset …: HTTP 502" from before the cap was
  // recognised) wait for the cap to renew instead, and are built by themselves.
  if (params.get("storagewait") === "1") {
    const { STORAGE_CAP_NOTE } = await import("@/lib/media/pictures");
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const { data: failed } = await admin.from("content_items").select("id, title, render_error").eq("brand_id", brand.id).eq("render_status", "failed").gte("updated_at", since).not("voiceover_asset_id", "is", null).limit(200);
    const rows = ((failed ?? []) as { id: string; title: string; render_error: string | null }[]).filter((r) => /^asset [0-9a-f-]{36}: HTTP (502|503)/.test(r.render_error ?? ""));
    if (params.get("go") === "1" && rows.length > 0) await admin.from("content_items").update({ render_status: "voiced", render_error: STORAGE_CAP_NOTE }).in("id", rows.map((r) => r.id));
    return NextResponse.json({ posts: rows.length, moved: params.get("go") === "1", titles: rows.map((r) => r.title) });
  }

  // ?assetprobe=<asset id>: where one media file is kept and what its
  // storage answers (status and the start of any error), to find why a
  // download fails. No file contents are returned.
  const assetProbe = params.get("assetprobe");
  if (assetProbe && /^[0-9a-f-]{36}$/i.test(assetProbe)) {
    const { data: asset } = await admin.from("media_assets").select("storage_path, storage_target_id, external_id, mime_type, size_bytes, created_at").eq("id", assetProbe).maybeSingle();
    if (!asset) return NextResponse.json({ error: "No such asset" }, { status: 404 });
    const a = asset as { storage_path: string; storage_target_id: string | null; mime_type: string | null; size_bytes: number | null; created_at: string };
    let provider = "supabase";
    let url: string | null = null;
    if (!a.storage_target_id) {
      const { data, error } = await admin.storage.from("media").createSignedUrl(a.storage_path, 300);
      if (!data) return NextResponse.json({ provider, signError: error?.message ?? "no signed url" });
      url = data.signedUrl;
    } else {
      const { data: target } = await admin.from("storage_targets").select("provider, name").eq("id", a.storage_target_id).maybeSingle();
      provider = String((target as { provider?: string } | null)?.provider ?? "unknown");
      if (!["google_drive", "box"].includes(provider)) {
        const { signedAssetUrl } = await import("@/lib/storage/fetch");
        url = await signedAssetUrl(admin, assetProbe, 300).catch((e: unknown) => { throw new Error(`sign: ${e instanceof Error ? e.message : e}`); });
      }
    }
    if (!url) return NextResponse.json({ provider, note: "read through the provider's API" });
    const res = await fetch(url, { headers: { Range: "bytes=0-15" } }).catch((e: unknown) => ({ ok: false, status: 0, text: async () => (e instanceof Error ? e.message : String(e)) }) as unknown as Response);
    const body = res.ok ? "" : (await res.text()).slice(0, 400);
    return NextResponse.json({ provider, mime: a.mime_type, size: a.size_bytes, created: a.created_at, status: res.status, error: body, host: new URL(url).host });
  }

  // ?coverof=<post id>: a short-lived link to that post's latest cover, to
  // look at it (files kept in the app's own storage only).
  const coverOf = params.get("coverof");
  if (coverOf && /^[0-9a-f-]{36}$/i.test(coverOf)) {
    const { coverOf: tag } = await import("@/lib/media/system-media");
    const { data: assets } = await admin.from("media_assets").select("id, created_at").eq("brand_id", brand.id).contains("tags", [tag(coverOf)]).order("created_at", { ascending: false }).limit(1);
    const asset = (assets ?? [])[0] as { id: string; created_at: string } | undefined;
    if (!asset) return NextResponse.json({ error: "No cover yet" }, { status: 404 });
    // The image itself, wherever it is kept (the app's storage or the owner's).
    const { fetchAssetBytes } = await import("@/lib/storage/fetch");
    const file = await fetchAssetBytes(admin, asset.id);
    if (!file) return NextResponse.json({ error: "The cover could not be read" }, { status: 502 });
    return new NextResponse(new Uint8Array(file.bytes), { headers: { "Content-Type": "image/jpeg", "X-Cover-Created": asset.created_at, "Cache-Control": "no-store" } });
  }

  // ?buildmissing=1: posts waiting for approval or a schedule that have no
  // video or slides, with what the worker would start; &go=1 starts it now.
  if (params.get("buildmissing") === "1") {
    const { buildMissingMedia, postsMissingMedia } = await import("@/lib/media/build-missing");
    const posts = await postsMissingMedia(admin, { brandId: brand.id });
    const started = params.get("go") === "1" ? await buildMissingMedia(admin, { brandId: brand.id, limit: 30 }) : null;
    return NextResponse.json({ missing: posts.map((p) => ({ title: p.title, status: p.status, render: p.renderStatus, error: p.renderError?.slice(0, 160) ?? null, tries: p.tries, plan: p.plan })), started });
  }

  // ?retryvoices=1: voiceovers that failed for a network reason ("fetch
  // failed") go back to the worker's queue, and the worker is started.
  if (params.get("retryvoices") === "1") {
    const { WORKER_VOICE_FAILED, WORKER_VOICE_NOTE, isNetworkFailure } = await import("@/lib/media/voice-note");
    const { data: failed } = await admin.from("content_items").select("id, title, render_error").eq("brand_id", brand.id).eq("render_status", "failed").ilike("render_error", `${WORKER_VOICE_FAILED}%`).neq("status", "published").limit(200);
    const rows = ((failed ?? []) as { id: string; title: string; render_error: string | null }[]).filter((r) => isNetworkFailure(r.render_error ?? ""));
    if (rows.length > 0) {
      await admin.from("content_items").update({ render_status: "voicing", render_error: WORKER_VOICE_NOTE }).in("id", rows.map((r) => r.id));
      const { startRenderWorker } = await import("@/lib/worker-dispatch");
      await startRenderWorker({ now: true });
    }
    return NextResponse.json({ requeued: rows.length, titles: rows.map((r) => r.title) });
  }

  // ?keeper=1: runs the slot keeper for this brand now and shows its report.
  if (params.get("keeper") === "1") {
    const { keepSlots } = await import("@/lib/content/keeper");
    const { data: full } = await admin.from("brands").select("id, created_by, timezone, primary_language").eq("id", brand.id).single();
    const report = await keepSlots(admin, full as { id: string; created_by: string; timezone: string | null; primary_language: string | null }, Date.now() + 250_000);
    return NextResponse.json(report ?? { off: true });
  }

  // ?mergeknowledge=1: proposes possible duplicates now (nothing is merged;
  // the owner reviews them on Personal knowledge) and lists them.
  if (params.get("mergeknowledge") === "1") {
    const { suggestDuplicates, readSuggestions } = await import("@/lib/knowledge/merge");
    const count = await suggestDuplicates(admin, brand.id, brand.created_by, Date.now() + 260_000);
    const view = await readSuggestions(admin, brand.id);
    return NextResponse.json({ proposed: count, groups: view.map((g) => `${g.title}  <=  ${g.facts.map((f) => f.title).join(" | ")}`) });
  }

  // ?tagknowledge=1: tags Personal knowledge facts not tagged yet (topics and
  // core profile), as many as fit in this request, and shows the result.
  if (params.get("tagknowledge") === "1") {
    const { tagUntaggedFacts } = await import("@/lib/knowledge/tagging");
    const result = await tagUntaggedFacts(admin, { limit: 400, deadline: Date.now() + 240_000 });
    const { data: facts } = await admin.from("personal_knowledge").select("title, tags").eq("brand_id", brand.id).eq("verified", true).limit(2000);
    const rows = (facts ?? []) as { title: string; tags: string[] | null }[];
    const topicCount: Record<string, number> = {};
    for (const r of rows) for (const t of r.tags ?? []) if (t.startsWith("topic:")) topicCount[t.slice(6)] = (topicCount[t.slice(6)] ?? 0) + 1;
    return NextResponse.json({ ...result, facts: rows.length, core: rows.filter((r) => (r.tags ?? []).includes("core")).map((r) => r.title), topics: topicCount, untagged: rows.filter((r) => !(r.tags ?? []).includes("tagged")).length });
  }

  // ?routes=1: each agent's own model order (first three), as Model routing shows it.
  if (params.get("routes") === "1") {
    const { data: agentRows } = await admin.from("ai_agents").select("key, name").or(`brand_id.is.null,brand_id.eq.${brand.id}`).order("sort_order");
    const { data: order } = await admin.from("agent_routes").select("agent_key, position, ai_models(model_id)").eq("brand_id", brand.id).order("position", { ascending: true });
    const view: Record<string, string[]> = {};
    for (const row of (order ?? []) as unknown as { agent_key: string; ai_models: { model_id: string } | { model_id: string }[] | null }[]) {
      const m = Array.isArray(row.ai_models) ? row.ai_models[0] : row.ai_models;
      (view[row.agent_key] ??= []).push(m?.model_id ?? "?");
    }
    const seen = new Set<string>();
    const agents = ((agentRows ?? []) as { key: string; name: string }[]).filter((a) => !seen.has(a.key) && seen.add(a.key));
    return NextResponse.json(Object.fromEntries(agents.map((a) => [`${a.name} (${a.key})`, (view[a.key] ?? ["automatic"]).slice(0, 3)])));
  }

  // ?questionlog=1: where the owner's questions come from: every question
  // record of the last hours, per post, in order (created, suggested,
  // answered, skipped), to see posts asked more than once.
  if (params.get("questionlog") === "1") {
    const since = new Date(Date.now() - Number(params.get("hours") ?? 6) * 3_600_000).toISOString();
    const { data: rows } = await admin.from("audit_logs").select("entity_id, actor_type, details, created_at").eq("brand_id", brand.id).eq("action", "content.owner_questions").gte("created_at", since).order("id", { ascending: true }).limit(3000);
    type Row = { entity_id: string; actor_type: string; details: { questions?: string[]; answered?: boolean; skipped?: boolean; source?: string; suggestedAt?: string } | null; created_at: string };
    const byPost = new Map<string, Row[]>();
    for (const r of (rows ?? []) as Row[]) byPost.set(r.entity_id, [...(byPost.get(r.entity_id) ?? []), r]);
    const ids = [...byPost.keys()];
    const { data: posts } = ids.length ? await admin.from("content_items").select("id, title, status").in("id", ids) : { data: [] };
    const info = new Map(((posts ?? []) as { id: string; title: string; status: string }[]).map((p) => [p.id, p]));
    // A new question set after an answered or skipped one: the post asked again.
    const askedAgain: string[] = [];
    let newSets = 0;
    for (const [id, list] of byPost) {
      let closed = false;
      let prev = "";
      for (const r of list) {
        const qs = JSON.stringify(r.details?.questions ?? []);
        const isNew = r.actor_type === "system" && !r.details?.answered && !r.details?.suggestedAt && qs !== prev;
        if (isNew) {
          newSets += 1;
          if (closed) askedAgain.push(`${info.get(id)?.title ?? id} (${info.get(id)?.status}) at ${r.created_at.slice(11, 16)}`);
        }
        if (r.details?.answered) closed = true;
        prev = qs;
      }
    }
    return NextResponse.json({ posts: byPost.size, newQuestionSets: newSets, askedAgainAfterAnswerOrSkip: askedAgain.length, askedAgain: askedAgain.slice(0, 40) });
  }

  // ?commonquestions=1: works out the "Answer once" groups now and lists them.
  if (params.get("commonquestions") === "1") {
    const { refreshCommonQuestions, readCommonQuestions } = await import("@/lib/content/owner-questions");
    const result = await refreshCommonQuestions(admin, brand.id, brand.created_by, params.get("force") === "1");
    const groups = await readCommonQuestions(admin, brand.id);
    return NextResponse.json({ ...result, groups: groups.map((g) => `${g.question} (${new Set(g.items.map((i) => i.postId)).size} posts)${g.suggestion ? ` => ${g.suggestion.slice(0, 100)}` : ""}`) });
  }

  // ?unaskgeneral=1: posts waiting for the owner's answers that never promised
  // the owner's own story or test (a general topic the reviewers sent their
  // way). Lists them; with &go=1 closes their questions and rewrites them as
  // general posts, as "Write it without my details" does.
  if (params.get("unaskgeneral") === "1") {
    const { postsAwaitingAnswers, readOwnerQuestions, saveOwnerQuestions } = await import("@/lib/content/owner-questions");
    const { promisesOwnStory, WITHOUT_DETAILS_NOTE } = await import("@/lib/content/owner-questions-core");
    const { data: open } = await admin.from("content_items").select("id, title, status, campaign_id, ideas(angle)").eq("brand_id", brand.id).not("status", "in", "(approved,published)").limit(1000);
    const rows = (open ?? []) as unknown as { id: string; title: string; status: string; campaign_id: string | null; ideas: { angle: string | null } | { angle: string | null }[] | null }[];
    const waiting = await postsAwaitingAnswers(admin, brand.id, rows.map((r) => r.id));
    const campaignIds = [...new Set(rows.map((r) => r.campaign_id).filter((c): c is string => Boolean(c)))];
    const { data: camps } = campaignIds.length ? await admin.from("campaigns").select("id, name, objective, brief, key_points").in("id", campaignIds) : { data: [] };
    const campaignOf = new Map(((camps ?? []) as { id: string; name: string; objective: string | null; brief: string | null; key_points: string | null }[]).map((c) => [c.id, c]));
    // &all=1: every waiting post, personal or not (questions switched off).
    const everyPost = params.get("all") === "1";
    const general = rows.filter((r) => {
      if (!waiting.has(r.id)) return false;
      if (everyPost) return true;
      const c = r.campaign_id ? campaignOf.get(r.campaign_id) : undefined;
      const idea = Array.isArray(r.ideas) ? r.ideas[0] : r.ideas;
      return !promisesOwnStory(r.title, [idea?.angle, c?.name, c?.objective, c?.brief, c?.key_points]);
    });
    if (params.get("go") === "1" && general.length > 0) {
      for (const post of general) {
        const asked = await readOwnerQuestions(admin, brand.id, post.id);
        if (asked && !asked.answered) await saveOwnerQuestions(admin, { id: post.id, brand_id: brand.id }, { ...asked, answered: true, skipped: true }, { type: "system", id: null });
        await admin.from("content_items").update({ revision_note: WITHOUT_DETAILS_NOTE, render_status: "none" }).eq("id", post.id);
      }
      const { enqueue } = await import("@/lib/content/queue");
      await enqueue(admin, brand.id, general.map((p) => p.id));
    }
    return NextResponse.json({ waiting: waiting.size, general: general.length, keptAsking: waiting.size - general.length, done: params.get("go") === "1", titles: general.map((p) => p.title) });
  }

  // ?dedupeknowledge=1: lists Personal knowledge facts stored more than once
  // (same title and wording); with &go=1 keeps the newest copy of each and
  // removes the rest. Same title with different wording is only listed.
  if (params.get("dedupeknowledge") === "1") {
    const { data: facts } = await admin.from("personal_knowledge").select("id, title, body, updated_at").eq("brand_id", brand.id).order("updated_at", { ascending: false }).limit(5000);
    const norm = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
    const seen = new Map<string, string>();
    const extra: string[] = [];
    const byTitle = new Map<string, Set<string>>();
    for (const f of (facts ?? []) as { id: string; title: string; body: string }[]) {
      const key = `${norm(f.title)}\u0000${norm(f.body)}`;
      if (seen.has(key)) extra.push(f.id);
      else seen.set(key, f.id);
      (byTitle.get(norm(f.title)) ?? byTitle.set(norm(f.title), new Set()).get(norm(f.title))!).add(norm(f.body));
    }
    if (params.get("go") === "1" && extra.length > 0) await admin.from("personal_knowledge").delete().in("id", extra);
    const differing = [...byTitle.entries()].filter(([, bodies]) => bodies.size > 1).map(([title, bodies]) => `${title} (${bodies.size} versions)`);
    return NextResponse.json({ facts: (facts ?? []).length, exactCopies: extra.length, removed: params.get("go") === "1" ? extra.length : 0, sameTitleDifferentWording: differing });
  }

  // ?written=1: where every post the writing queue finished stands now.
  if (params.get("written") === "1") {
    const { data: jobs } = await admin.from("generation_jobs").select("content_id, status").eq("brand_id", brand.id).limit(2000);
    const ids = ((jobs ?? []) as { content_id: string; status: string }[]).filter((j) => j.status === "done").map((j) => j.content_id);
    const { data: posts } = ids.length ? await admin.from("content_items").select("id, status, render_status").in("id", ids) : { data: [] };
    const { postsAwaitingAnswers } = await import("@/lib/content/owner-questions");
    const waiting = await postsAwaitingAnswers(admin, brand.id, ids);
    const counts: Record<string, number> = {};
    for (const p of (posts ?? []) as { id: string; status: string; render_status: string | null }[]) {
      const key = waiting.has(p.id) && !["approved", "published"].includes(p.status) ? `${p.status} (waiting for your answers)` : p.status;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return NextResponse.json({ jobsDone: ids.length, postsFound: (posts ?? []).length, deleted: ids.length - (posts ?? []).length, counts });
  }

  // ?posts=1: the latest posts with their state, to pick one to check.
  if (params.get("posts") === "1") {
    const { data: posts } = await admin.from("content_items").select("id, title, format, status, proposed_date, render_status, slides_status, video_asset_id, campaign_id, updated_at").eq("brand_id", brand.id).order("updated_at", { ascending: false }).limit(30);
    return NextResponse.json({ posts });
  }

  // ?datepublished=1: gives every post that went out without a date the day
  // it first went out (the publisher also does this on each run).
  if (params.get("datepublished") === "1") {
    const { datePublishedPosts } = await import("@/lib/social/publish");
    const problems: string[] = [];
    const dated = await datePublishedPosts(admin, problems);
    return NextResponse.json({ dated, problems });
  }

  // ?routeagents=<model name>&agents=a,b[&enable=1]: puts that model first in
  // the order of just those agents (the owner's choice of model per agent),
  // loading the provider's model list first when the model is not in it yet,
  // and switching the model on when asked.
  const routeAgents = params.get("routeagents");
  if (routeAgents && /^[\w.:/-]{2,120}$/.test(routeAgents)) {
    const agents = (params.get("agents") ?? "").split(",").map((a) => a.trim()).filter((a) => /^[a-z_]{2,40}$/.test(a));
    if (agents.length === 0) return NextResponse.json({ error: "Name the agents: &agents=scriptwriter,critic" }, { status: 400 });
    const { data: providers } = await admin.from("ai_providers").select("id, name, base_url, enabled").eq("owner_id", brand.created_by);
    const findModel = async () => {
      const ids = (providers ?? []).map((p) => p.id as string);
      const { data: models } = ids.length > 0 ? await admin.from("ai_models").select("id, model_id, enabled, provider_id").in("provider_id", ids).eq("model_id", routeAgents) : { data: [] };
      return (models ?? [])[0] as { id: string; model_id: string; enabled: boolean; provider_id: string } | undefined;
    };
    let model = await findModel();
    let synced: unknown = null;
    if (!model) {
      const { isAnthropic } = await import("@/lib/ai/anthropic-core");
      const claude = (providers ?? []).find((p) => isAnthropic(p.base_url as string));
      if (claude && /^claude-/.test(routeAgents)) {
        const { syncProviderModels } = await import("@/lib/ai/gateway");
        synced = await syncProviderModels(claude.id as string, brand.created_by).catch((error: unknown) => (error instanceof Error ? error.message : "sync failed"));
        model = await findModel();
      }
    }
    if (!model) return NextResponse.json({ error: `No model named ${routeAgents} among the owner's providers.`, synced }, { status: 404 });
    if (params.get("enable") === "1" && !model.enabled) await admin.from("ai_models").update({ enabled: true }).eq("id", model.id);
    const { putModelFirstForAll } = await import("@/lib/ai/route-first");
    const result = await putModelFirstForAll(admin, brand.id, model.id, agents);
    const { data: order } = await admin.from("agent_routes").select("agent_key, position, ai_models(model_id)").eq("brand_id", brand.id).in("agent_key", agents).order("position", { ascending: true });
    const view: Record<string, string[]> = {};
    for (const row of (order ?? []) as unknown as { agent_key: string; ai_models: { model_id: string } | { model_id: string }[] | null }[]) {
      const m = Array.isArray(row.ai_models) ? row.ai_models[0] : row.ai_models;
      (view[row.agent_key] ??= []).push(m?.model_id ?? "?");
    }
    return NextResponse.json({ model: model.model_id, enabled: params.get("enable") === "1" || model.enabled, synced, ...result, order: view });
  }

  // ?routefirst=<model name>: puts that model first in every agent's order
  // (the same as the owner's "Put it first everywhere" button).
  const routeFirst = params.get("routefirst");
  if (routeFirst && /^[\w.:/-]{2,120}$/.test(routeFirst)) {
    const { data: providers } = await admin.from("ai_providers").select("id, name, enabled").eq("owner_id", brand.created_by);
    const providerIds = (providers ?? []).map((p) => p.id as string);
    const { data: models } = providerIds.length > 0 ? await admin.from("ai_models").select("id, model_id, enabled, provider_id, input_cost_per_mtok, output_cost_per_mtok").in("provider_id", providerIds).eq("model_id", routeFirst) : { data: [] };
    const model = (models ?? []).find((m) => m.enabled) ?? (models ?? [])[0];
    if (!model) return NextResponse.json({ error: `No model named ${routeFirst} among the owner's providers.`, providers: (providers ?? []).map((p) => p.name) }, { status: 404 });
    const { putModelFirstForAll } = await import("@/lib/ai/route-first");
    const result = await putModelFirstForAll(admin, brand.id, model.id as string);
    const { data: budgetRow } = await admin.from("brands").select("ai_monthly_budget_usd, ai_paused").eq("id", brand.id).maybeSingle();
    const provider = (providers ?? []).find((p) => p.id === model.provider_id);
    return NextResponse.json({ model: model.model_id, modelEnabled: model.enabled, provider: provider?.name, providerEnabled: provider?.enabled, paid: Number(model.input_cost_per_mtok) > 0 || Number(model.output_cost_per_mtok) > 0, ...result, budget: budgetRow });
  }

  const rebuildId = params.get("rebuild");
  if (rebuildId && /^[0-9a-f-]{36}$/i.test(rebuildId)) {
    const { data: queued } = await admin
      .from("content_items")
      .update({ render_status: "voiced", render_error: null })
      .eq("id", rebuildId)
      .eq("brand_id", brand.id)
      .neq("status", "published")
      .not("voiceover_asset_id", "is", null)
      .in("render_status", ["ready", "failed", "voiced"])
      .select("id")
      .maybeSingle();
    if (!queued) return NextResponse.json({ error: "That post has no voiceover to build from, or is being worked on now." }, { status: 409 });
    return NextResponse.json({ rebuilding: rebuildId, worker: await startRenderWorker({ now: true }) });
  }

  // "?refootage=<id>": edit a post's footage again, exactly as the button on
  // the post does. With "&mode=" (auto, narrate, talk, montage), "&context="
  // and "&language=", how it is to be edited is changed first.
  const refootageId = params.get("refootage");
  if (refootageId && /^[0-9a-f-]{36}$/i.test(refootageId)) {
    const { data: post } = await admin.from("content_items").select("id").eq("id", refootageId).eq("brand_id", brand.id).neq("status", "published").maybeSingle();
    if (!post || !(await footageSource(admin, refootageId))) return NextResponse.json({ error: "That post was not made from footage, or is already published." }, { status: 409 });
    if (params.has("mode") || params.has("context")) {
      await saveFootageBrief(admin, { brandId: brand.id, userId: null, contentId: refootageId, brief: { mode: footageMode(params.get("mode")), context: cleanContext(params.get("context")) } });
    }
    // "&language=Hindi" (or English): the language of the voiceover and captions.
    const language = params.get("language");
    if (language === "Hindi" || language === "English") await admin.from("content_items").update({ language }).eq("id", refootageId);
    await queueFootage(admin, refootageId);
    return NextResponse.json({ refootage: refootageId, brief: await footageBrief(admin, refootageId) });
  }

  // "?probe=1": ask every switched-on model one word and report which
  // answered, exactly as "Test every model now" on the AI Gateway page does.
  // "?knowledge=seed": add to Personal Knowledge what the owner has already
  // told the system, as items awaiting the owner's confirmation.
  if (params.get("knowledge") === "seed") {
    const { seedKnowledge } = await import("@/lib/knowledge/seed-data");
    return NextResponse.json({ brand: brand.name, ...(await seedKnowledge(admin, brand)) });
  }

  // "?stock=add&count=25": add free stock photographs about the brand's
  // topics to the Media library (a batch per call).
  if (params.get("stock") === "add") {
    const { addStockPhotos } = await import("@/lib/media/stock-library");
    const count = Math.max(1, Math.min(40, Number(params.get("count")) || 25));
    return NextResponse.json({ brand: brand.name, ...(await addStockPhotos(admin, brand.id, { count })) });
  }

  // "?aitasks=1": the latest AI work started from a button, and how it ended.
  if (params.get("aitasks") === "1") {
    const { data } = await admin.from("audit_logs").select("details, created_at").eq("brand_id", brand.id).eq("action", "ai.task").order("id", { ascending: false }).limit(8);
    return NextResponse.json({ brand: brand.name, tasks: data ?? [] });
  }

  if (params.get("probe") === "1") {
    const { probeModels } = await import("@/lib/ai/probe");
    const { probeSummary } = await import("@/lib/ai/probe-core");
    const outcome = await probeModels(brand.created_by as string);
    return NextResponse.json({ summary: probeSummary(outcome.results, outcome.skippedPaid), results: outcome.results.map(({ model, provider, ok, ms, error }) => ({ model, provider, ok, seconds: Math.round(ms / 100) / 10, error: error?.slice(0, 120) })) });
  }

  // "?revoice=<id>": record one post's voice again with the worker's built-in
  // voice (the video is rebuilt from it straight after).
  const revoiceId = params.get("revoice");
  if (revoiceId && /^[0-9a-f-]{36}$/i.test(revoiceId)) {
    const { data: post } = await admin.from("content_items").select("id, script").eq("id", revoiceId).eq("brand_id", brand.id).neq("status", "published").maybeSingle();
    if (!post || !post.script) return NextResponse.json({ error: "That post has no script to record, or is already published." }, { status: 409 });
    await queueWorkerVoice(admin, revoiceId);
    return NextResponse.json({ revoicing: revoiceId });
  }

  let selfTest: SelfTest | null = null;
  if (params.get("selftest") === "1") selfTest = await startSelfTest(admin, brand);
  const report = await runSystemCheck(admin, brand, { deep: params.get("deep") === "1" });
  return NextResponse.json({ verdict: verdict(report.checks), counts: tally(report.checks), selfTest, ...report });
}
