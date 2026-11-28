import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// TEMPORARY one-off maintenance (removed once used; no screen, no button):
// posts written with ChatGPT before its prompts got the newer hook, cover and
// script rules, to rewrite them with those rules. Worker password only.
//   GET  ?days=30            the posts, by stage
//   GET  ?days=30&prompt=1   the prompt (rules + each post's current script) for those awaiting approval
//   POST ?import=1           the rewritten words (the same JSON a chat app replies with)
export const maxDuration = 300;

const RULES_SINCE = Date.parse("2026-11-27T15:15:00.000Z");
const NOTE =
  "Rewrite this post with the rules above. Write a new hook that wins the hook contest (keep the old one only if it passes all six tests), give the cover words, and rebuild the script so it pays off within the first 10 seconds and holds the viewer to the end. Keep the topic, the facts and the sources; add no new claims.";

async function context() {
  const admin = createAdminClient();
  const { data: brands } = await admin.from("brands").select("id, name").order("created_at").limit(1);
  return { admin, brand: brands?.[0] as { id: string; name: string } | undefined };
}

export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const { admin, brand } = await context();
  if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });
  const params = request.nextUrl.searchParams;
  const days = Math.min(365, Math.max(1, Number(params.get("days")) || 30));
  const since = Date.now() - days * 86_400_000;
  const { WRITER_NOTE } = await import("@/lib/content/batch");

  const { data: rows } = await admin
    .from("content_items")
    .select("id, title, hook, script, status, format, proposed_date, updated_at")
    .eq("brand_id", brand.id)
    .ilike("quality_summary", `${WRITER_NOTE.chat}%`)
    .limit(3000);
  type Row = { id: string; title: string; hook: string | null; script: string | null; status: string; format: string; proposed_date: string | null; updated_at: string };
  const posts = (rows ?? []) as Row[];
  const ids = posts.map((p) => p.id);
  const writtenAt = new Map<string, string>();
  const jobsOf = new Map<string, Set<string>>();
  for (let i = 0; i < ids.length; i += 150) {
    const part = ids.slice(i, i + 150);
    const [{ data: versions }, { data: jobs }] = await Promise.all([
      admin.from("content_versions").select("content_id, created_at").in("content_id", part).eq("note", WRITER_NOTE.chat).order("created_at", { ascending: false }).limit(3000),
      admin.from("publish_jobs").select("content_id, status").in("content_id", part).in("status", ["queued", "publishing", "published"]),
    ]);
    for (const v of (versions ?? []) as { content_id: string; created_at: string }[]) if (!writtenAt.has(v.content_id)) writtenAt.set(v.content_id, v.created_at);
    for (const j of (jobs ?? []) as { content_id: string; status: string }[]) jobsOf.set(j.content_id, (jobsOf.get(j.content_id) ?? new Set()).add(j.status));
  }
  const stage = (p: Row) => {
    const js = jobsOf.get(p.id) ?? new Set();
    return p.status === "published" || js.has("published") ? "published" : js.has("queued") || js.has("publishing") ? "scheduled" : p.status;
  };
  const listed = posts
    .map((p) => ({ ...p, at: writtenAt.get(p.id) ?? p.updated_at }))
    .filter((p) => Date.parse(p.at) >= since)
    .map((p) => ({ ...p, newRules: Date.parse(p.at) >= RULES_SINCE, stage: stage(p) }))
    .sort((a, b) => (a.proposed_date ?? "9999").localeCompare(b.proposed_date ?? "9999"));
  const before = listed.filter((p) => !p.newRules);
  const byStage = before.reduce<Record<string, number>>((m, p) => ({ ...m, [p.stage]: (m[p.stage] ?? 0) + 1 }), {});

  if (params.get("prompt") === "1") {
    const awaiting = new Set(["draft", "ready_for_approval", "needs_revision"]);
    const wanted = (params.get("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    const chosen = before.filter((p) => awaiting.has(p.stage) && (wanted.length === 0 || wanted.includes(p.id)));
    const { batchParts, postsToWrite } = await import("@/lib/content/batch");
    const found = await postsToWrite(admin, brand, { from: "2000-01-01", to: "2999-12-31", undated: true }, { again: true });
    const scripts = new Map(chosen.map((p) => [p.id, p.script ?? ""]));
    const batch = found.filter((p) => scripts.has(p.id)).map((p) => ({ ...p, note: p.note ? `${p.note} ${NOTE}` : NOTE, current: scripts.get(p.id) || null }));
    const today = new Date().toISOString().slice(0, 10);
    const out = await batchParts(admin, brand, batch, today, { size: 100, knowledge: true });
    return NextResponse.json({ posts: batch.map((p) => ({ id: p.id, code: p.code, title: p.title, date: p.date })), guide: out.guide, body: out.parts.map((p) => p.body).join("\n\n") });
  }

  return NextResponse.json({
    days,
    total: listed.length,
    beforeNewRules: before.length,
    withNewRules: listed.length - before.length,
    byStageBefore: byStage,
    posts: before.map((p) => ({ id: p.id, title: p.title, stage: p.stage, date: p.proposed_date, writtenAt: p.at, hook: p.hook })),
  });
}

export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const { admin, brand } = await context();
  if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });
  // POST ?reopen=1: ["<post id>", …] — scheduled posts the owner asked to
  // rewrite: back to approval (queued channel posts cancelled; approving
  // again schedules them again), the rewrite note set, kept for ChatGPT.
  if (request.nextUrl.searchParams.get("reopen") === "1") {
    let ids: unknown;
    try {
      ids = JSON.parse(await request.text());
    } catch {
      return NextResponse.json({ error: "Not JSON" }, { status: 400 });
    }
    const wanted = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10);
    const { data: posts } = await admin.from("content_items").select("id, title, status").eq("brand_id", brand.id).in("id", wanted);
    const { data: out } = await admin.from("publish_jobs").select("content_id, status").in("content_id", wanted).in("status", ["publishing", "published"]);
    const live = new Set(((out ?? []) as { content_id: string }[]).map((j) => j.content_id));
    const done: string[] = [];
    const skipped: string[] = [];
    for (const p of (posts ?? []) as { id: string; title: string; status: string }[]) {
      if (live.has(p.id) || p.status === "published") {
        skipped.push(`${p.title}: already out`);
        continue;
      }
      await admin.from("publish_jobs").update({ status: "canceled", error: "Sent back to be rewritten with ChatGPT." }).eq("content_id", p.id).eq("status", "queued");
      await admin.from("content_items").update({ status: "ready_for_approval", revision_note: NOTE, render_status: "none" }).eq("id", p.id).eq("brand_id", brand.id).in("status", ["approved", "ready_for_approval", "needs_revision"]);
      done.push(p.id);
    }
    const { claimPosts } = await import("@/lib/content/batch");
    await claimPosts(admin, brand.id, null, done);
    return NextResponse.json({ reopened: done.length, skipped });
  }

  // POST ?scenes=1: [{"id": "P-…", "visuals": [...], "scenes": [...]}] — the
  // scene plan for posts already rewritten (awaiting approval): saved as their
  // newest picture plan, so their videos get boards and footage scene by scene.
  if (request.nextUrl.searchParams.get("scenes") === "1") {
    let list: unknown;
    try {
      list = JSON.parse(await request.text());
    } catch {
      return NextResponse.json({ error: "Not JSON" }, { status: 400 });
    }
    if (!Array.isArray(list)) return NextResponse.json({ error: "Expected a list" }, { status: 400 });
    const { postCode, parseScenes, VISUAL_PHRASES_ACTION } = await import("@/lib/content/batch-core");
    const { data: rows } = await admin.from("content_items").select("id, title, status, scene_plan").eq("brand_id", brand.id).in("status", ["draft", "ready_for_approval", "needs_revision"]).limit(2000);
    const byCode = new Map(((rows ?? []) as { id: string; title: string; status: string; scene_plan: unknown }[]).map((r) => [postCode(r.id), r]));
    const saved: { code: string; title: string; scenes: number; boards: number }[] = [];
    const skipped: string[] = [];
    for (const item of list.slice(0, 40) as { id?: unknown; visuals?: unknown; scenes?: unknown }[]) {
      const code = String(item.id ?? "");
      const post = byCode.get(code);
      if (!post) {
        skipped.push(`${code}: not awaiting approval`);
        continue;
      }
      const scenes = parseScenes(item.scenes);
      const phrases = (Array.isArray(item.visuals) ? item.visuals : []).filter((v): v is string => typeof v === "string").slice(0, 12);
      if (scenes.length === 0) {
        skipped.push(`${code}: no scenes`);
        continue;
      }
      await admin.from("audit_logs").insert({ brand_id: brand.id, actor_type: "system", action: VISUAL_PHRASES_ACTION, entity_type: "content_item", entity_id: post.id, details: { phrases, scenes, by: "chat" } });
      // A picture plan kept from before is made again from the new one.
      if (Array.isArray(post.scene_plan) && post.scene_plan.length > 0) {
        const cleared = (post.scene_plan as Record<string, unknown>[]).map((r) => {
          const { visual: _v, visualKey: _k, ...rest } = r;
          return rest;
        });
        await admin.from("content_items").update({ scene_plan: cleared }).eq("id", post.id);
      }
      saved.push({ code, title: post.title, scenes: scenes.length, boards: scenes.filter((x) => x.board).length });
    }
    return NextResponse.json({ saved, skipped });
  }
  if (request.nextUrl.searchParams.get("import") !== "1") return NextResponse.json({ error: "Nothing to do" }, { status: 400 });
  const text = (await request.text()).slice(0, 400_000);
  const { importAnswers } = await import("@/lib/content/batch");
  const result = await importAnswers(admin, brand.id, text, "chat", { again: true });
  return NextResponse.json(result);
}
