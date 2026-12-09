import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { isClaimedNote, isNetworkFailure, voiceTries, WORKER_VOICE_FAILED, WORKER_VOICE_NOTE } from "@/lib/media/voice-note";
import { registerGeneratedAsset } from "@/lib/storage";
import { totalSeconds, voiceScenes } from "@/lib/media/scenes";
import { CLONED_VOICE_TAG, showsPresenter } from "@/lib/media/presenter-core";
import { loadPresenter, postPresenterChoice, tagAsset } from "@/lib/media/presenter";
import { startLipsync } from "@/lib/media/presenter-lipsync";

export const maxDuration = 60;

type Body = {
  contentId?: string;
  ok?: boolean;
  storage_path?: string;
  storage_target_id?: string | null;
  external_id?: string | null;
  size?: number;
  seconds?: number;
  // How long each scene came out when the voice was recorded scene by scene.
  sceneSeconds?: number[] | null;
  // Which voice recorded it ("clone" for the owner's cloned voice).
  engine?: string;
  error?: string;
};

// The worker reports the outcome of a voiceover it recorded here. On success
// it registers the mp3, stores the scene plan, and marks the post "voiced" so
// the render worker can assemble the video; on failure it records the reason.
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
  const { data: item } = await admin.from("content_items").select("id, brand_id, title, script, format, language").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });

  // The result counts only while the post is still as the worker claimed it.
  // If its words changed meanwhile (rewritten, edited, voice asked again),
  // the post is already waiting for a new recording: this one is dropped, so
  // an old voice never replaces the new words.
  const { data: current } = await admin.from("content_items").select("render_status, render_error").eq("id", body.contentId).maybeSingle();
  const state = (current ?? {}) as { render_status?: string | null; render_error?: string | null };
  if (state.render_status !== "voicing" || !isClaimedNote(state.render_error)) {
    return NextResponse.json({ ok: true, stale: true });
  }

  if (!body.ok) {
    // A network failure (the upload connection dropped) is tried again, up to
    // three times; anything else, or a third failure, is shown to the owner.
    const tries = voiceTries(state.render_error ?? null);
    if (isNetworkFailure(body.error ?? "") && tries < 3) {
      await admin.from("content_items").update({ render_status: "voicing", render_error: `${WORKER_VOICE_NOTE} [try ${tries + 1}]` }).eq("id", body.contentId);
      return NextResponse.json({ ok: true, retry: tries + 1 });
    }
    await admin
      .from("content_items")
      .update({ render_status: "failed", render_error: `${WORKER_VOICE_FAILED}: ${body.error ?? "no reason was given"}`.slice(0, 500) })
      .eq("id", body.contentId);
    return NextResponse.json({ ok: true });
  }

  if (!body.storage_path) return NextResponse.json({ error: "Missing storage_path" }, { status: 400 });

  let assetId: string;
  try {
    assetId = await registerGeneratedAsset(admin, item.brand_id, {
      storage_path: body.storage_path,
      storage_target_id: body.storage_target_id ?? null,
      external_id: body.external_id ?? null,
      name: `voiceover-${body.contentId}.mp3`,
      mime: "audio/mpeg",
      size: Number(body.size) > 0 ? Number(body.size) : 0,
      uploadedBy: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the voiceover.";
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", body.contentId);
    return NextResponse.json({ error: message }, { status: 200 });
  }

  // The owner's cloned voice is marked on the file, so the video is given
  // the presenter only when the voice really is the owner's.
  const cloned = body.engine === "clone";
  if (cloned) await tagAsset(admin, assetId, CLONED_VOICE_TAG);

  // When the worker recorded scene by scene, the scenes take their real
  // lengths, so pictures and captions follow the voice exactly. Otherwise the
  // estimate stands and is fitted to the recording when the video is built.
  const planned = voiceScenes(item.format, item.script ?? "");
  const real = Array.isArray(body.sceneSeconds) && body.sceneSeconds.length === planned.length && body.sceneSeconds.every((n) => Number(n) > 0) ? body.sceneSeconds.map(Number) : null;
  const scenes = real ? planned.map((scene, i) => ({ ...scene, seconds: Math.round(real[i] * 100) / 100 })) : planned;
  const seconds = Number(body.seconds) > 0 ? Number(body.seconds) : totalSeconds(scenes);
  await admin
    .from("content_items")
    .update({ voiceover_asset_id: assetId, voice_seconds: seconds, scene_plan: scenes, render_status: "voiced", render_error: null })
    .eq("id", body.contentId);
  // A video that shows the owner: its lip-sync is started now, in parts side
  // by side (presenter-lipsync.ts); the video is made when they are done.
  let lipsync = false;
  if (cloned) {
    try {
      const presenter = await loadPresenter(admin, item.brand_id);
      const language = (item as { language?: string | null }).language ?? null;
      if (showsPresenter(presenter, { format: item.format, language, choice: await postPresenterChoice(admin, body.contentId) })) {
        lipsync = Boolean(await startLipsync(admin, { id: body.contentId, brand_id: item.brand_id, voiceover_asset_id: assetId, scene_plan: scenes, format: item.format }, presenter));
      }
    } catch (error) {
      console.error(`lip-sync for ${body.contentId.slice(0, 8)}: ${error instanceof Error ? error.message : "not started"}`);
    }
  }
  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "voice",
    title: "Voiceover ready to review",
    body: `About ${Math.round(seconds)} seconds, recorded ${cloned ? "in your cloned voice" : "with the built-in voice"}. ${lipsync ? "Your lip-sync is being made (about an hour for a short video, a few hours for a long one); the video is assembled after it." : "It will now be assembled into a video."}`,
    link: `/content/${body.contentId}`,
  });
  return NextResponse.json({ ok: true, assetId });
}
