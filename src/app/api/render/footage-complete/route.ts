import { NextResponse, type NextRequest } from "next/server";
import { describeImage } from "@/lib/ai/vision";
import { cronAuthorized } from "@/lib/cron-auth";
import { LINT_PENALTY, lintDraft } from "@/lib/content/lint";
import { VIDEO_TAG } from "@/lib/media/system-media";
import { registerGeneratedAsset } from "@/lib/storage";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

type Uploaded = { storage_path?: string; storage_target_id?: string | null; external_id?: string | null; size?: number };
// A clip the worker already had described (while narrating) carries its
// description, so it is not looked at a second time.
type Clip = Uploaded & { seconds?: number; thumb?: string; description?: string; tags?: string[] };
type Body = Uploaded & {
  contentId?: string;
  ok?: boolean;
  error?: string;
  // "talk": the owner speaking, edited down. "clips": footage joined into a
  // montage with music. "narrated": the clips under a voiceover written from
  // what they show. The last two save their clips to the library.
  mode?: "talk" | "clips" | "narrated";
  // Who wrote a narration: the brand's writer, or the owner (their own edit).
  wordsBy?: "writer" | "owner";
  seconds?: number;
  sourceSeconds?: number;
  title?: string;
  hook?: string;
  script?: string;
  caption?: string;
  hashtags?: string[];
  scenes?: { caption: string; narration?: string; seconds: number; clip?: number }[];
  summary?: string;
  clips?: Clip[];
};

// Tags for clips the editor cut from footage. They are the owner's own
// material, so unlike finished videos they are offered to posts as visuals.
const CLIP_TAGS = ["clip", "from-footage"];

// The worker reports the outcome of editing the owner's footage here. On
// success the finished video is recorded and the post is put in front of the
// owner for approval with what was kept as its script; clips cut from footage
// without speech are added to the library, described so posts can find them.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body.contentId) return NextResponse.json({ error: "Missing contentId" }, { status: 400 });

  const admin = createAdminClient();
  const { data: item } = await admin.from("content_items").select("id, brand_id, title, language, status, caption, hashtags, brands(created_by)").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });
  const ownerId = ((Array.isArray(item.brands) ? item.brands[0] : item.brands) as { created_by: string } | null)?.created_by ?? null;

  const failed = async (message: string) => {
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", body.contentId as string);
    await admin.from("notifications").insert({ brand_id: item.brand_id, type: "video", severity: "warning", title: "Your footage could not be edited", body: message.slice(0, 300), link: `/content/${body.contentId}` });
  };
  if (!body.ok) {
    await failed(body.error ?? "The edit failed.");
    return NextResponse.json({ ok: true });
  }
  if (!body.storage_path) return NextResponse.json({ error: "Missing storage_path" }, { status: 400 });

  let videoId: string;
  try {
    videoId = await registerGeneratedAsset(admin, item.brand_id, {
      storage_path: body.storage_path,
      storage_target_id: body.storage_target_id ?? null,
      external_id: body.external_id ?? null,
      name: `video-${body.contentId}.mp4`,
      mime: "video/mp4",
      size: Number(body.size) > 0 ? Number(body.size) : 0,
      uploadedBy: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the video.";
    await failed(message);
    return NextResponse.json({ error: message }, { status: 200 });
  }

  const title = (body.title ?? "").trim().slice(0, 200) || item.title;
  await admin.from("media_assets").update({ tags: [VIDEO_TAG], description: `The finished video for “${title.slice(0, 150)}”, edited from your own footage.` }).eq("id", videoId);

  // Clips from footage without speech join the library, each described from a
  // frame so posts can find it. A description that cannot be had is left for later.
  const clipIds: string[] = [];
  const clips = (body.clips ?? []).filter((c) => typeof c.storage_path === "string").slice(0, 12);
  const deadline = Date.now() + 200_000;
  for (const [index, clip] of clips.entries()) {
    try {
      const name = `${item.title.replace(/^A short from your footage:\s*/i, "").slice(0, 80) || "Footage"} · clip ${index + 1}.mp4`;
      const id = await registerGeneratedAsset(admin, item.brand_id, { storage_path: clip.storage_path as string, storage_target_id: clip.storage_target_id ?? null, external_id: clip.external_id ?? null, name, mime: "video/mp4", size: Number(clip.size) > 0 ? Number(clip.size) : 0, uploadedBy: ownerId });
      clipIds.push(id);
      let description = typeof clip.description === "string" ? clip.description.trim().slice(0, 1000) : "";
      let tags = [...new Set([...CLIP_TAGS, ...(Array.isArray(clip.tags) ? clip.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [])])].slice(0, 20);
      if (!description && ownerId && typeof clip.thumb === "string" && clip.thumb.startsWith("data:image/") && clip.thumb.length < 400_000 && Date.now() < deadline) {
        const seen = await describeImage({ ownerId, brandId: item.brand_id, dataUrl: clip.thumb, kind: "video", filename: name });
        if (seen.ok) {
          description = seen.description;
          tags = [...new Set([...tags, ...seen.tags])].slice(0, 20);
        }
      }
      await admin.from("media_assets").update({ tags, description: description || null, duration_seconds: Number(clip.seconds) > 0 ? Number(clip.seconds) : null }).eq("id", id);
    } catch {
      // One clip that cannot be recorded does not undo the rest.
    }
  }

  const hook = (body.hook ?? "").trim().slice(0, 500);
  const script = (body.script ?? "").trim().slice(0, 6000);
  // A caption or hashtags the owner already wrote are kept when this edit brings none
  // (a montage has no words; a narration rebuilt from the owner's own edit brings only the script).
  const caption = (body.caption ?? "").trim().slice(0, 2000) || String(item.caption ?? "");
  const sentTags = (body.hashtags ?? []).map((h) => String(h).replace(/^#+/, "").trim()).filter(Boolean).slice(0, 12);
  const hashtags = sentTags.length > 0 ? sentTags : Array.isArray(item.hashtags) ? (item.hashtags as string[]) : [];
  const scenes = (body.scenes ?? []).filter((s) => typeof s.caption === "string" && Number(s.seconds) > 0).slice(0, 80);
  const linted = script ? lintDraft({ hook, script, caption, hashtags, mediaIds: [] }, { format: "short_video", language: item.language ?? "English", hasSources: false }) : null;
  // The length of footage decides how long its words are, so the usual
  // minimum length for a written script does not apply here.
  const issues = (linted?.issues ?? []).filter((i) => i.rule !== "too_short");
  const lint = linted ? { issues, score: Math.max(0, 100 - issues.reduce((sum, i) => sum + LINT_PENALTY[i.severity], 0)) } : null;
  const summary = (body.summary ?? "").slice(0, 1400) || "Edited from your own footage.";
  // A narration is spoken by a voice, so the usual checks on a script apply
  // and can hold it back; the owner's own words are never blocked.
  const narrated = body.mode === "narrated" && body.wordsBy !== "owner";

  const values: Record<string, unknown> = {
    title,
    hook: hook || null,
    script,
    caption,
    hashtags,
    scene_plan: scenes,
    voice_seconds: Number(body.seconds) > 0 ? Math.round(Number(body.seconds) * 100) / 100 : null,
    video_asset_id: videoId,
    render_status: "ready",
    render_error: null,
    quality_score: lint ? lint.score : null,
    quality_blocked: false,
    quality_summary: narrated && lint && lint.issues.length > 0 ? `${summary} Checks on the words: ${lint.issues.slice(0, 3).map((i) => i.message).join(" ")}`.slice(0, 1900) : summary,
    // A narration is written by the brand's writer; everything else here is
    // the owner's own words.
    written_by: body.mode === "narrated" && body.wordsBy !== "owner" ? "ai" : "owner",
  };
  // An approved or published post keeps its state; anything else now waits for approval.
  if (item.status !== "approved" && item.status !== "published") values.status = "ready_for_approval";
  let { error } = await admin.from("content_items").update(values).eq("id", body.contentId);
  if (error && (error.code === "PGRST204" || /written_by/.test(error.message))) {
    delete values.written_by;
    ({ error } = await admin.from("content_items").update(values).eq("id", body.contentId));
  }
  if (error) {
    await failed(error.message);
    return NextResponse.json({ error: error.message }, { status: 200 });
  }

  const { data: lastVersion } = await admin.from("content_versions").select("version").eq("content_id", body.contentId).order("version", { ascending: false }).limit(1);
  await admin.from("content_versions").insert({
    content_id: body.contentId,
    brand_id: item.brand_id,
    version: Number(lastVersion?.[0]?.version ?? 0) + 1,
    title,
    hook: hook || null,
    script,
    caption,
    author: "agent",
    note: body.mode === "clips" ? "A montage cut from your own footage" : body.mode === "narrated" ? "Narrated from your own footage" : "Edited from your own footage",
    created_by: ownerId,
  });

  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "video",
    title: body.mode === "clips" ? "Your footage was cut into clips" : body.mode === "narrated" ? "Your footage was narrated" : "Your footage is edited",
    body:
      body.mode === "clips"
        ? `${clipIds.length} clip${clipIds.length === 1 ? "" : "s"} were added to the Media library and joined into a short montage. Review the montage, add a caption and approve.`
        : body.mode === "narrated"
          ? `“${title}”: a voiceover was written for your clips and read over them. Watch it, edit the words if you wish (then build the video again), and approve.`
          : `“${title}”: ${summary.slice(0, 220)} Review and approve.`,
    link: `/content/${body.contentId}`,
  });
  return NextResponse.json({ ok: true, videoId, clips: clipIds.length });
}
