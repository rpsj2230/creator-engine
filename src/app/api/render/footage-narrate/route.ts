import { NextResponse, type NextRequest } from "next/server";
import { runAgent } from "@/lib/ai/gateway";
import { describeImage } from "@/lib/ai/vision";
import { parseIdentity, voiceBrief } from "@/lib/brand-kit/identity";
import { cronAuthorized } from "@/lib/cron-auth";
import { narratorGender } from "@/lib/media/builtin-voices";
import { FOOTAGE_MAX_SECONDS } from "@/lib/media/footage";
import { narrationPrompt, ownerNarration, parseNarration, settleNarration, type NarrationLine, type SeenClip } from "@/lib/media/footage-narration";
import { footageBrief } from "@/lib/media/footage-queue";
import { agreeWithNarrator, narratorNote } from "@/lib/media/hindi-gender";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

type Body = { contentId?: string; sourceTitle?: string; clips?: { index?: number; seconds?: number; thumb?: string }[] };
type Seen = { index: number; description: string; tags: string[] };

// Looking at the frames may take this long at most; the writer needs the rest.
const LOOK_MS = 110_000;
const MAX_CLIPS = 12;

// The worker sends a frame from each clip of a piece of footage; this says
// what the voiceover should be. An AI model that can see describes every
// frame, then the brand's writer turns the descriptions, with whatever the
// owner said about the footage, into one line of narration per clip.
//
// It never invents a narration it cannot stand behind: with no frame looked
// at and nothing from the owner there is nothing to write from, and with no
// writer answering there are no words, so the worker is told and makes a
// montage with music instead.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const frames = (body.clips ?? [])
    .filter((c) => Number.isInteger(c.index) && Number(c.seconds) > 0)
    .slice(0, MAX_CLIPS)
    .map((c) => ({ index: c.index as number, seconds: Number(c.seconds), thumb: typeof c.thumb === "string" && c.thumb.startsWith("data:image/") && c.thumb.length < 400_000 ? c.thumb : "" }));
  if (!body.contentId || frames.length === 0) return NextResponse.json({ error: "Missing contentId or clips" }, { status: 400 });

  const admin = createAdminClient();
  const { data: item } = await admin.from("content_items").select("id, brand_id, language, script, scene_plan, brands(created_by, name)").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });
  const brand = (Array.isArray(item.brands) ? item.brands[0] : item.brands) as { created_by: string; name: string } | null;
  if (!brand) return NextResponse.json({ ok: false, seen: [], reason: "The brand for this post could not be found." });
  const language = item.language ?? "English";

  const [{ data: kit }, brief] = await Promise.all([admin.from("brand_kits").select("*").eq("brand_id", item.brand_id).maybeSingle(), footageBrief(admin, item.id)]);
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const gender = narratorGender(identity, language);
  const agree = (lines: NarrationLine[]) => lines.map((line) => ({ ...line, text: agreeWithNarrator(line.text, gender, language) }));

  // The owner rewrote the words of an earlier narration: those are used as
  // they are, on the same clips, and no model is asked.
  const mine = ownerNarration(item.script ?? "", Array.isArray(item.scene_plan) ? (item.scene_plan as { clip?: unknown; narration?: unknown }[]) : []);
  if (mine && mine.length > 0 && mine.every((line) => frames.some((f) => f.index === line.clip))) {
    return NextResponse.json({ ok: true, by: "owner", model: null, lines: agree(mine), title: "", caption: "", hashtags: [], seen: [], note: "The words are yours, as you edited them." });
  }

  // Look at each frame. The first is tried alone, to learn which model works;
  // the rest then go to that model, three at a time. If the first cannot be
  // looked at, the others would fail the same way, so they are not tried.
  const seen = new Map<number, Seen>();
  let prefer: string | null = null;
  let skip: string[] = [];
  let lookProblem = "";
  const look = async (frame: (typeof frames)[number]) => {
    if (!frame.thumb) return;
    const result = await describeImage({ ownerId: brand.created_by, brandId: item.brand_id, dataUrl: frame.thumb, kind: "video", filename: `${body.sourceTitle ?? "footage"} · clip ${frame.index}`, hint: { prefer, skip } });
    skip = [...new Set([...skip, ...result.failed])];
    if (result.ok) {
      prefer = result.model;
      seen.set(frame.index, { index: frame.index, description: result.description, tags: result.tags });
    } else {
      lookProblem = result.reason;
    }
  };
  const lookAtAll = async () => {
    try {
      const [first, ...rest] = frames;
      await look(first);
      if (seen.size === 0) return;
      for (let i = 0; i < rest.length; i += 3) await Promise.all(rest.slice(i, i + 3).map(look));
    } catch (error) {
      lookProblem = error instanceof Error ? error.message : "The frames could not be looked at.";
    }
  };
  // Whatever has been seen when the time is up is what the writer gets.
  await Promise.race([lookAtAll(), new Promise((resolve) => setTimeout(resolve, LOOK_MS))]);
  const seenList = [...seen.values()];

  if (seenList.length === 0 && !brief.context) {
    return NextResponse.json({
      ok: false,
      seen: [],
      reason: `No AI model could look at this footage (${lookProblem.slice(0, 200) || "it took too long"}), and nothing was written about it, so there was nothing to narrate from. Say what the video is about when you start the edit, or switch on a model that can see in AI Gateway.`,
    });
  }

  const described = new Map(seenList.map((s) => [s.index, s.description]));
  const clips: SeenClip[] = frames.map((f) => ({ index: f.index, seconds: f.seconds, seen: described.get(f.index) ?? "" }));
  let reply = null;
  let model: string | null = null;
  let problem = "";
  try {
    const result = await runAgent({
      brandId: item.brand_id,
      ownerId: brand.created_by,
      agentKey: "scriptwriter",
      task: "footage_narration",
      maxTokens: 1800,
      input: narrationPrompt({ clips, context: brief.context, language, brandName: brand.name, sourceTitle: body.sourceTitle, brandVoice: voiceBrief(identity), narratorNote: narratorNote(gender, language) }),
    });
    if (result.ok) {
      reply = settleNarration(parseNarration(result.text), clips, { maxSeconds: FOOTAGE_MAX_SECONDS });
      model = result.model;
      if (!reply) problem = "the writer's reply could not be used as a narration";
    } else {
      problem = `no AI model answered (${result.detail.slice(0, 160)})`;
    }
  } catch (error) {
    problem = `the writer could not be asked (${error instanceof Error ? error.message.slice(0, 160) : "unknown error"})`;
  }
  if (!reply) return NextResponse.json({ ok: false, seen: seenList, reason: `A voiceover could not be written: ${problem}.` });

  return NextResponse.json({
    ok: true,
    by: "writer",
    model,
    lines: agree(reply.lines),
    title: reply.title,
    caption: reply.caption,
    hashtags: reply.hashtags.length > 0 ? reply.hashtags : identity.brandHashtags,
    seen: seenList,
    note:
      seenList.length === 0
        ? "No AI model could look at the clips, so the voiceover was written from what you said about the video alone. Check that it suits the pictures."
        : seenList.length < frames.length
          ? `${seenList.length} of ${frames.length} clips were looked at; the lines for the others were written from your notes and the clips around them.`
          : "",
  });
}
