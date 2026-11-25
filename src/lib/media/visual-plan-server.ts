import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isTechnical, parseVisualPlan, planKey, visualPrompt, type SceneVisual } from "./visual-plan";
import { stockQueries } from "./stock";

type Row = { caption?: unknown; narration?: unknown; visual?: unknown; visualKey?: unknown };

const textOf = (r: Row) => (typeof r.narration === "string" && r.narration.trim() ? r.narration : typeof r.caption === "string" ? r.caption : "").replace(/\s+/g, " ").trim();

// The plan for a post's scenes: kept with the scene plan and made again only
// when the words change. One short AI request (the writer's model, low
// effort); without an answer the scenes fall back to footage searched by
// their own words, and the plan is asked for again next time.
export async function ensureVisualPlan(admin: SupabaseClient, post: { id: string; brand_id: string; title: string | null; pillarName: string; scene_plan: unknown; language?: string | null }): Promise<SceneVisual[] | null> {
  const rows = (Array.isArray(post.scene_plan) ? post.scene_plan : []) as Row[];
  if (rows.length === 0) return null;
  const narrations = rows.map(textOf);
  const key = planKey(narrations);
  if (rows[0]?.visualKey === key && rows.every((r) => r.visual && typeof r.visual === "object")) return rows.map((r) => r.visual as SceneVisual);

  const fallback = (i: number) => stockQueries(typeof rows[i]?.caption === "string" ? (rows[i].caption as string) : narrations[i], i)[0] ?? "city street people";
  const { data: brand } = await admin.from("brands").select("created_by").eq("id", post.brand_id).maybeSingle();
  const ownerId = (brand as { created_by?: string } | null)?.created_by;
  if (!ownerId) return null;
  const { runAgent } = await import("@/lib/ai/gateway");
  const reply = await runAgent({
    brandId: post.brand_id,
    ownerId,
    agentKey: "scriptwriter",
    task: "visual_plan",
    input: visualPrompt({ title: post.title ?? "", pillar: post.pillarName, technical: isTechnical(post.pillarName, post.title ?? ""), scenes: narrations, language: post.language ?? undefined }),
    maxTokens: 3000,
    budgetMs: 30_000,
    effort: "low",
  }).catch(() => null);
  if (!reply?.ok) return narrations.map((_, i) => ({ kind: "footage" as const, query: fallback(i) }));
  const plan = parseVisualPlan(reply.text, narrations, fallback);
  await admin
    .from("content_items")
    .update({ scene_plan: rows.map((r, i) => ({ ...r, visual: plan[i], ...(i === 0 ? { visualKey: key } : {}) })) })
    .eq("id", post.id);
  return plan;
}
