import { NextResponse, type NextRequest } from "next/server";
import { spokenScript, voiceScenes } from "@/lib/media/scenes";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { builtInVoice, OWN_VOICE_SPEC, voiceLanguage, voiceSpeed } from "@/lib/media/builtin-voices";
import { agreeWithNarrator } from "@/lib/media/hindi-gender";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { claimedNote, voiceTries } from "@/lib/media/voice-note";
import { prepareGeneratedUpload } from "@/lib/storage";
import type { VoiceJob } from "@/lib/media/render-job";
import { CLONE_VOICE_SPEC, usesClonedVoice } from "@/lib/media/presenter-core";
import { postPresenterChoice } from "@/lib/media/presenter";

export const maxDuration = 60;

// Claims a post waiting for the worker's built-in voice: one the app handed
// over because no online voice answered. The worker records the audio and
// reports to voice-complete.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();

  const [candidate] = await waitingVoiceovers(admin, 1);
  if (!candidate) return NextResponse.json({ empty: true });

  // Claim it only if nothing changed since, so two workers never collide.
  const { data: claimed } = await admin
    .from("content_items")
    .update({ render_status: "voicing", render_error: claimedNote(voiceTries(candidate.render_error ?? null)) })
    .eq("id", candidate.id)
    .eq("render_status", candidate.render_status)
    .select("id")
    .maybeSingle();
  if (!claimed) return NextResponse.json({ empty: true });

  const fail = async (message: string) => {
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", candidate.id);
    return NextResponse.json({ error: message }, { status: 200 });
  };

  if (!candidate.script || candidate.script.trim().length < 20) return fail("Write or generate the script before voicing.");

  let output;
  try {
    output = await prepareGeneratedUpload(admin, candidate.brand_id, `voiceover-${candidate.id}.mp3`, "audio/mpeg");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not prepare the upload destination.");
  }

  // The voice chosen in Settings for this post's language (a default applies
  // until a choice is made).
  const { data: kit } = await admin.from("brand_kits").select("*").eq("brand_id", candidate.brand_id).maybeSingle();
  const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  const language = candidate.language ?? "English";
  const chosen = builtInVoice(voiceLanguage(language) === "Hindi" ? identity.builtInVoiceHindi : identity.builtInVoice, language);

  // In Hindi a speaker's own verbs differ for a man and a woman ("दिखाऊँगा" /
  // "दिखाऊँगी"), so the script is matched to the voice that will read it. The
  // stored script is corrected too, so the captions show the words as spoken.
  const script = agreeWithNarrator(candidate.script, chosen.gender, language);
  if (script !== candidate.script) await admin.from("content_items").update({ script }).eq("id", candidate.id);

  const speed = voiceSpeed((kit as { voice_rate?: unknown } | null)?.voice_rate);
  const narrator = { spec: chosen.spec, lang: chosen.lang, speed, cloneAssetId: chosen.spec === OWN_VOICE_SPEC ? identity.ownVoiceAssetId : null };
  // A presenter video is read in the owner's cloned voice (and every English
  // video, if the owner chose that). If it cannot record, the narrator reads
  // it, and the video is then made without the presenter.
  const cloned = usesClonedVoice(identity.presenter, { format: candidate.format, language, choice: await postPresenterChoice(admin, candidate.id) });
  const voiceJob: VoiceJob = {
    contentId: candidate.id,
    brandId: candidate.brand_id,
    language,
    script: spokenScript(script),
    parts: voiceScenes(candidate.format, script).map((scene) => scene.narration),
    voice: cloned ? { spec: CLONE_VOICE_SPEC, lang: "en-us", speed: 1, cloneAssetId: identity.presenter.voiceAssetId, fallback: narrator } : narrator,
    output,
  };
  return NextResponse.json({ voiceJob });
}
