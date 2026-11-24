import { NextResponse, type NextRequest } from "next/server";
import { runAgent } from "@/lib/ai/gateway";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { cronAuthorized } from "@/lib/cron-auth";
import { flagSentences, FOOTAGE_MAX_SECONDS, FOOTAGE_TARGET_SECONDS, parsePlan, planPrompt, settlePlan, type Sentence } from "@/lib/media/footage";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

type Body = { contentId?: string; sentences?: { id?: number; start?: number; end?: number; text?: string }[] };

// The worker sends what was said in a recording, sentence by sentence; this
// decides which sentences the short keeps. The brand's writer is asked first,
// since choosing what makes a strong short is a matter of judgement. Whatever
// it answers is checked, and when no model answers the choice is made by rule
// (drop false starts, repeats and talk about the recording; keep the rest).
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const sentences: Sentence[] = (body.sentences ?? [])
    .filter((s) => Number.isInteger(s.id) && Number.isFinite(s.start) && Number.isFinite(s.end) && typeof s.text === "string")
    .slice(0, 400)
    .map((s) => ({ id: s.id as number, start: s.start as number, end: s.end as number, text: (s.text as string).slice(0, 600), words: [] }));
  if (!body.contentId || sentences.length === 0) return NextResponse.json({ error: "Missing contentId or sentences" }, { status: 400 });

  const admin = createAdminClient();
  const { data: item } = await admin.from("content_items").select("id, brand_id, language, brands(created_by, name)").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });
  const brand = (Array.isArray(item.brands) ? item.brands[0] : item.brands) as { created_by: string; name: string } | null;

  const flags = flagSentences(sentences);
  let reply = null;
  let model: string | null = null;
  let note = "";
  if (brand) {
    try {
      const result = await runAgent({
        brandId: item.brand_id,
        ownerId: brand.created_by,
        agentKey: "scriptwriter",
        task: "footage_edit",
        maxTokens: 1500,
        input: planPrompt({ sentences, flags, target: FOOTAGE_TARGET_SECONDS, max: FOOTAGE_MAX_SECONDS, language: item.language ?? "English" }),
      });
      if (result.ok) {
        reply = parsePlan(result.text);
        model = result.model;
        if (!reply) note = "The writer's reply could not be read, so the choice was made by rule.";
      } else {
        note = `No AI model answered (${result.detail.slice(0, 160)}), so the choice was made by rule.`;
      }
    } catch (error) {
      note = `The writer could not be asked (${error instanceof Error ? error.message.slice(0, 160) : "unknown error"}), so the choice was made by rule.`;
    }
  }

  const plan = settlePlan(reply?.keep ?? null, sentences, flags);
  const kept = sentences.filter((s) => plan.keep.includes(s.id));
  // Words for the post when the writer gave none: the opening sentences as said.
  const { data: kit } = await admin.from("brand_kits").select("*").eq("brand_id", item.brand_id).maybeSingle();
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const firstWords = (kept[0]?.text ?? "").replace(/[.?!]+$/, "").split(/\s+/).slice(0, 8).join(" ");
  return NextResponse.json({
    keep: plan.keep,
    by: plan.by,
    model: plan.by === "writer" ? model : null,
    note: plan.by === "writer" ? "" : note || "The writer's choice left too little, so the choice was made by rule.",
    title: (plan.by === "writer" && reply?.title) || firstWords || "A short from your footage",
    caption: (plan.by === "writer" && reply?.caption) || kept.slice(0, 2).map((s) => s.text).join(" "),
    hashtags: plan.by === "writer" && reply && reply.hashtags.length > 0 ? reply.hashtags : identity.brandHashtags,
    flags: Object.fromEntries(flags),
  });
}
