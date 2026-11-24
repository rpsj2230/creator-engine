import { NextResponse, type NextRequest } from "next/server";
import { FRAME_SIZES, type WatermarkPosition } from "@/lib/brand-kit/overlay";
import { cronAuthorized } from "@/lib/cron-auth";
import { FOOTAGE_MAX_SECONDS, FOOTAGE_TARGET_SECONDS } from "@/lib/media/footage";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { builtInVoice, OWN_VOICE_SPEC, voiceLanguage, voiceSpeed } from "@/lib/media/builtin-voices";
import { footageBrief, footageSource, requeueStuckFootage, waitingFootage } from "@/lib/media/footage-queue";
import { resolveMusic } from "@/lib/media/music";
import type { FootageJob } from "@/lib/media/render-job";
import { FOOTAGE_NOTE } from "@/lib/media/voice-note";
import { prepareGeneratedUpload } from "@/lib/storage";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

// Clips saved when the footage has no speech.
const MAX_CLIPS = 8;

// The render worker calls this to claim the next post whose video is to be
// edited from the owner's own footage. It marks the post as being worked on
// and returns a self-contained job: which recording, the brand's look, and
// where to put the result.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();

  await requeueStuckFootage(admin);
  const [candidate] = await waitingFootage(admin, 1);
  if (!candidate) return NextResponse.json({ empty: true });

  // Claim it only if it is still waiting, so two workers never take the same post.
  const { data: claimed } = await admin
    .from("content_items")
    .update({ render_status: "rendering", render_error: null })
    .eq("id", candidate.id)
    .eq("render_status", "voicing")
    .eq("render_error", FOOTAGE_NOTE)
    .select("id")
    .maybeSingle();
  if (!claimed) return NextResponse.json({ empty: true });

  const fail = async (message: string) => {
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", candidate.id);
    return NextResponse.json({ error: message }, { status: 200 });
  };

  const source = await footageSource(admin, candidate.id);
  if (!source) return fail("The footage for this post is no longer in the library. Choose a video in the Media library and start again.");

  const [{ data: kit }, { data: brand }, brief] = await Promise.all([
    admin.from("brand_kits").select("*").eq("brand_id", candidate.brand_id).maybeSingle(),
    admin.from("brands").select("primary_language").eq("id", candidate.brand_id).maybeSingle(),
    footageBrief(admin, candidate.id),
  ]);
  // The voice that reads a narration: the one chosen in Settings for the post's language.
  const language = candidate.language ?? (brand?.primary_language as string | null) ?? "English";
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const chosen = builtInVoice(voiceLanguage(language) === "Hindi" ? identity.builtInVoiceHindi : identity.builtInVoice, language);
  const music = resolveMusic({
    postPreset: null,
    kitPreset: typeof kit?.music_preset === "string" ? kit.music_preset : null,
    kitAssetId: (kit?.music_asset_id as string | null) ?? null,
    seed: candidate.id,
    category: "general",
    text: candidate.title ?? "",
  });

  let output;
  const clipOutputs = [];
  try {
    output = await prepareGeneratedUpload(admin, candidate.brand_id, `video-${candidate.id}.mp4`, "video/mp4");
    for (let i = 0; i < MAX_CLIPS; i++) clipOutputs.push(await prepareGeneratedUpload(admin, candidate.brand_id, `clip-${candidate.id}-${i + 1}.mp4`, "video/mp4"));
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not prepare the upload destination.");
  }

  const footageJob: FootageJob = {
    contentId: candidate.id,
    brandId: candidate.brand_id,
    sourceAssetId: source.id,
    sourceTitle: source.title,
    language,
    mode: brief.mode,
    voice: { spec: chosen.spec, lang: chosen.lang, speed: voiceSpeed((kit as { voice_rate?: unknown } | null)?.voice_rate), cloneAssetId: chosen.spec === OWN_VOICE_SPEC ? identity.ownVoiceAssetId : null },
    frame: FRAME_SIZES.vertical,
    fps: 30,
    colors: {
      background: kit?.background_color ?? "#04050c",
      accent: kit?.accent_color ?? "#38bdf8",
      text: kit?.text_color ?? "#ffffff",
    },
    musicAssetId: music.assetId,
    musicTrack: music.track,
    watermark:
      kit?.watermark_enabled && kit?.watermark_asset_id
        ? {
            assetId: kit.watermark_asset_id as string,
            position: kit.watermark_position as WatermarkPosition,
            opacity: Number(kit.watermark_opacity),
            scale: Number(kit.watermark_scale),
            margin: Number(kit.watermark_margin),
          }
        : null,
    targetSeconds: FOOTAGE_TARGET_SECONDS,
    maxSeconds: FOOTAGE_MAX_SECONDS,
    output,
    clipOutputs,
  };
  return NextResponse.json({ footageJob });
}
