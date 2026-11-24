import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { WORKER_VOICE_FAILED } from "@/lib/media/voice-note";
import { registerGeneratedAsset } from "@/lib/storage";
import { planScenes, totalSeconds, spokenScript } from "@/lib/media/scenes";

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
  const { data: item } = await admin.from("content_items").select("id, brand_id, title, script").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });

  if (!body.ok) {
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

  // When the worker recorded scene by scene, the scenes take their real
  // lengths, so pictures and captions follow the voice exactly. Otherwise the
  // estimate stands and is fitted to the recording when the video is built.
  const planned = planScenes(spokenScript(item.script ?? ""));
  const real = Array.isArray(body.sceneSeconds) && body.sceneSeconds.length === planned.length && body.sceneSeconds.every((n) => Number(n) > 0) ? body.sceneSeconds.map(Number) : null;
  const scenes = real ? planned.map((scene, i) => ({ ...scene, seconds: Math.round(real[i] * 100) / 100 })) : planned;
  const seconds = Number(body.seconds) > 0 ? Number(body.seconds) : totalSeconds(scenes);
  await admin
    .from("content_items")
    .update({ voiceover_asset_id: assetId, voice_seconds: seconds, scene_plan: scenes, render_status: "voiced", render_error: null })
    .eq("id", body.contentId);
  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "voice",
    title: "Voiceover ready to review",
    body: `About ${Math.round(seconds)} seconds, recorded with the built-in voice. It will now be assembled into a video.`,
    link: `/content/${body.contentId}`,
  });
  return NextResponse.json({ ok: true, assetId });
}
