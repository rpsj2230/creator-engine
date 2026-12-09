import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { uploadGenerated } from "@/lib/storage";
import { spokenScript, totalSeconds, voiceScenes } from "./scenes";
import { buildSsml, voiceFor } from "./ssml";
import { engineLabel, onlineVoiceAvailable, synthesizeSpeech, type TtsEngine } from "./tts";
import { queueWorkerVoice } from "./voice-queue";
import { parsePresenter, usesClonedVoice } from "./presenter-core";
import { postPresenterChoice } from "./presenter";

// `queued` means no online voice answered, so the worker is recording it.
export type VoiceOutcome = { ok: true; seconds: number; queued?: boolean } | { ok: false; error: string };

// Narrates a post's script and stores the audio. Also saves the scene plan the
// video will use. Leaves approval and publishing untouched.
export async function generateVoiceover(contentId: string, ownerId: string): Promise<VoiceOutcome> {
  const admin = createAdminClient();
  const { data: item } = await admin
    .from("content_items")
    .select("id, brand_id, script, language, status, format")
    .eq("id", contentId)
    .single();
  if (!item) return { ok: false, error: "Content not found." };
  if (!item.script || item.script.trim().length < 20) return { ok: false, error: "Write or generate the script first." };
  if (item.status === "published") return { ok: false, error: "Published content is not re-voiced." };

  const { data: kitRow } = await admin.from("brand_kits").select("voice_locale, voice_name, hindi_voice_name, voice_rate, identity").eq("brand_id", item.brand_id).maybeSingle();
  const kit = {
    voice_locale: kitRow?.voice_locale ?? DEFAULT_KIT_VOICE.voice_locale,
    voice_name: kitRow?.voice_name ?? DEFAULT_KIT_VOICE.voice_name,
    hindi_voice_name: kitRow?.hindi_voice_name ?? DEFAULT_KIT_VOICE.hindi_voice_name,
    voice_rate: Number(kitRow?.voice_rate ?? 1),
  };

  // The owner's cloned voice (presenter videos, or every English video when
  // the owner chose that) is recorded on the worker, like the built-in voice.
  const identity = (kitRow as { identity?: unknown } | null)?.identity;
  const presenter = parsePresenter(identity && typeof identity === "object" ? (identity as Record<string, unknown>).presenter : null);
  const cloned = usesClonedVoice(presenter, { format: item.format, language: item.language, choice: await postPresenterChoice(admin, contentId) });

  // With no online voice set up, the worker's built-in voice records it.
  if (cloned || !onlineVoiceAvailable()) {
    await queueWorkerVoice(admin, contentId);
    return { ok: true, seconds: 0, queued: true };
  }

  await admin.from("content_items").update({ render_status: "voicing", render_error: null }).eq("id", contentId);
  const { locale, voice } = voiceFor(item.language, kit);
  // What is read aloud (a carousel's slide separators are not words).
  const spoken = spokenScript(item.script);
  const ssml = buildSsml(spoken, { locale, voice, rate: kit.voice_rate });

  let audio: ArrayBuffer;
  let engine: TtsEngine;
  try {
    const result = await synthesizeSpeech(ssml);
    audio = result.audio;
    engine = result.engine;
  } catch {
    // No online voice answered (not set up, over its limit, or unreachable):
    // the worker records it instead, so the post is never left without a voice.
    await queueWorkerVoice(admin, contentId);
    return { ok: true, seconds: 0, queued: true };
  }

  const scenes = voiceScenes(item.format, item.script);
  const seconds = totalSeconds(scenes);
  let assetId: string;
  try {
    assetId = await uploadGenerated(admin, item.brand_id, `voiceover-${contentId}.mp3`, "audio/mpeg", audio, ownerId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not store the voiceover.";
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", contentId);
    return { ok: false, error: message };
  }

  await admin
    .from("content_items")
    .update({ voiceover_asset_id: assetId, voice_seconds: seconds, scene_plan: scenes, render_status: "voiced", render_error: null })
    .eq("id", contentId);
  // The video can be assembled now, so the render worker is started at once.
  {
    const { startRenderWorker } = await import("@/lib/worker-dispatch");
    await startRenderWorker();
  }
  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "voice",
    title: "Voiceover ready to review",
    body: `About ${Math.round(seconds)} seconds, ${engineLabel(engine)}. Listen and approve, or edit the script and regenerate.`,
    link: `/content/${contentId}`,
  });
  return { ok: true, seconds };
}

const DEFAULT_KIT_VOICE = { voice_locale: "en-US", voice_name: "en-US-AvaMultilingualNeural", hindi_voice_name: "hi-IN-SwaraNeural" };
