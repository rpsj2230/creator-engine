import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isTechnical, parseBoard, parseVisualPlan, phrasePlan, placeScenes, planKey, rulePlan, visualPrompt, type Board, type SceneSpec, type SceneVisual } from "./visual-plan";
import { courseEpisodeOf, courseVisualRule } from "@/lib/content/series";
import { footageQueries } from "./stock";
import { safeQuery } from "./visual-rules";

type Row = { caption?: unknown; narration?: unknown; visual?: unknown; visualKey?: unknown; visualNote?: unknown };

const textOf = (r: Row) => (typeof r.narration === "string" && r.narration.trim() ? r.narration : typeof r.caption === "string" ? r.caption : "").replace(/\s+/g, " ").trim();

// The plan for a post's scenes: kept with the scene plan and made again only
// when the words change. One short AI request (the writer's model, low
// effort); without an answer the scenes fall back to footage searched by
// their own words, and the plan is asked for again next time.
export async function ensureVisualPlan(admin: SupabaseClient, post: { id: string; brand_id: string; title: string | null; pillarName: string; scene_plan: unknown; language?: string | null; visualRules?: string; blocked?: string[] }): Promise<SceneVisual[] | null> {
  const rows = (Array.isArray(post.scene_plan) ? post.scene_plan : []) as Row[];
  if (rows.length === 0) return null;
  const narrations = rows.map(textOf);
  // A course episode's build-along code (course-companion.ts): its lines can
  // be shown on code boards. A plan made before the code existed is made
  // again once it does.
  let code = "";
  if (courseEpisodeOf(post.title)) {
    const { readCompanion } = await import("@/lib/content/course-companion");
    code = (await readCompanion(admin, post.id).catch(() => null))?.code ?? "";
  }
  const key = `${planKey(narrations)}${code ? ":code" : ""}`;
  const blocked = post.blocked ?? [];
  // A kept plan is used as it is, except a search that touches a blocked
  // visual word (rules added after it was made), which becomes a neutral one.
  const withinRules = (plan: SceneVisual[]) => plan.map((v, i) => (v.kind === "footage" ? { ...v, query: safeQuery(v.query, blocked, i) } : v));
  if (rows[0]?.visualKey === key && rows.every((r) => r.visual && typeof r.visual === "object")) return withinRules(rows.map((r) => r.visual as SceneVisual));

  // Without a plan from a model: the specific subject each sentence names
  // (MRT, hawker centre, payslip…), else a general shot.
  const fallback = (i: number) => footageQueries(narrations[i] || (typeof rows[i]?.caption === "string" ? (rows[i].caption as string) : ""), i)[0] ?? "city street people";
  // Search phrases written with the script (ChatGPT): the plan is made from
  // them, with no AI request.
  const { VISUAL_PHRASES_ACTION } = await import("@/lib/content/batch-core");
  const { data: phraseRows } = await admin.from("audit_logs").select("details").eq("action", VISUAL_PHRASES_ACTION).eq("entity_id", post.id).order("id", { ascending: false }).limit(1);
  const details = (phraseRows?.[0] as { details?: { phrases?: unknown; diagrams?: unknown; scenes?: unknown } } | undefined)?.details;
  const phrases = (Array.isArray(details?.phrases) ? details.phrases : []) as unknown[];
  // The scene plan ChatGPT wrote with the script (boards and footage, sentence
  // by sentence, as the app's AI plans its own), and older replies' diagrams.
  const diagrams = (Array.isArray(details?.diagrams) ? details.diagrams : [])
    .map((d) => ({ at: typeof (d as { at?: unknown })?.at === "string" ? ((d as { at: string }).at) : "", board: parseBoard((d as { board?: unknown })?.board) }))
    .filter((d): d is { at: string; board: Board } => Boolean(d.at && d.board));
  const scenes: SceneSpec[] = (Array.isArray(details?.scenes) ? details.scenes : [])
    .map((d) => {
      const o = (d ?? {}) as { at?: unknown; board?: unknown; footage?: unknown };
      const at = typeof o.at === "string" ? o.at : "";
      const board = o.board ? parseBoard(o.board) : null;
      return board ? { at, board } : typeof o.footage === "string" ? { at, footage: o.footage } : { at };
    })
    .filter((d) => d.at && ("board" in d || "footage" in d));
  for (const d of diagrams) scenes.push(d);
  if ((phrases.length > 0 || scenes.length > 0) && !(typeof rows[0]?.visualNote === "string" && rows[0].visualNote)) {
    // When the writer planned the boards, its plan decides them (the rules add none).
    const planned = scenes.filter((x) => x.board).length >= 2;
    const plan = withinRules(placeScenes(phrasePlan(narrations, phrases.filter((p): p is string => typeof p === "string"), fallback, { ruleBoards: !planned }), narrations, scenes, { code }));
    await admin.from("content_items").update({ scene_plan: rows.map((r, i) => ({ ...r, visual: plan[i], ...(i === 0 ? { visualKey: key } : {}) })) }).eq("id", post.id);
    return plan;
  }
  const { data: brand } = await admin.from("brands").select("created_by").eq("id", post.brand_id).maybeSingle();
  const ownerId = (brand as { created_by?: string } | null)?.created_by;
  if (!ownerId) return null;
  const { runAgent } = await import("@/lib/ai/gateway");
  const reply = await runAgent({
    brandId: post.brand_id,
    ownerId,
    agentKey: "scriptwriter",
    task: "visual_plan",
    input: visualPrompt({ title: post.title ?? "", pillar: post.pillarName, technical: isTechnical(post.pillarName, post.title ?? ""), scenes: narrations, language: post.language ?? undefined, rules: [post.visualRules, courseVisualRule(post.title)].filter(Boolean).join("\n") || undefined, note: typeof rows[0]?.visualNote === "string" ? rows[0].visualNote : undefined, code: code || undefined }),
    // A long video has many scenes: more room to answer, and more time.
    maxTokens: Math.min(16_000, 600 + narrations.length * 80),
    budgetMs: narrations.length > 25 ? 150_000 : 30_000,
    effort: "low",
  }).catch(() => null);
  // No model answered: boards by rules (numbered points, figures), footage
  // for the rest; the AI plan is asked for again next time.
  if (!reply?.ok) return withinRules(rulePlan(narrations, fallback));
  const plan = withinRules(parseVisualPlan(reply.text, narrations, fallback, { code }));
  await admin
    .from("content_items")
    .update({ scene_plan: rows.map((r, i) => ({ ...r, visual: plan[i], ...(i === 0 ? { visualKey: key } : {}) })) })
    .eq("id", post.id);
  return plan;
}
