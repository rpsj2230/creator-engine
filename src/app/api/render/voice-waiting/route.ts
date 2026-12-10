import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { builtInVoice, needsSecondEngine, voiceEngine, voiceLanguage } from "@/lib/media/builtin-voices";
import { waitingFootage } from "@/lib/media/footage-queue";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { usesClonedVoice } from "@/lib/media/presenter-core";
import { postPresenterChoices } from "@/lib/media/presenter";

export const maxDuration = 30;

// How many voiceovers wait for the worker's built-in voice, and how many posts
// wait to be edited from footage (which may need a voice too, for a
// narration). The worker asks this first, so it only installs the voices or
// the speech recognition (or the owner's cloned voice) when there is work for them.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const [waiting, footage] = await Promise.all([waitingVoiceovers(admin, 20), waitingFootage(admin, 20)]);
  // The second engine's package is installed only when waiting work needs it:
  // a voiceover, or footage that may be narrated, whose brand chose one of its
  // voices (or the Hindi and Hinglish voice built on it) for that language.
  let pocket = 0;
  let indus = 0;
  // Voiceovers in the owner's cloned voice (presenter-core.ts), which needs
  // its own, larger set-up. The lip-sync and the looks run in their own
  // workflow (presenter.yml), which asks /api/render/presenter-waiting.
  let presenter = 0;
  const work = [...waiting, ...footage];
  const { data: kits } = await admin.from("brand_kits").select("*");
  const identityOf = new Map(((kits ?? []) as { brand_id: string; identity?: unknown }[]).map((k) => [k.brand_id, parseIdentity(k.identity)]));
  const choices = await postPresenterChoices(admin, waiting.map((w) => w.id));
  for (const one of work) {
    const identity = identityOf.get(one.brand_id) ?? parseIdentity(null);
    const chosen = builtInVoice(voiceLanguage(one.language) === "Hindi" ? identity.builtInVoiceHindi : identity.builtInVoice, one.language);
    if (needsSecondEngine(chosen.spec)) pocket += 1;
    if (voiceEngine(chosen.spec) === "indus") indus += 1;
  }
  for (const one of waiting) {
    const identity = identityOf.get(one.brand_id) ?? parseIdentity(null);
    if (usesClonedVoice(identity.presenter, { format: one.format, language: one.language, choice: choices.get(one.id) ?? null })) presenter += 1;
  }
  return NextResponse.json({ waiting: waiting.length, footage: footage.length, pocket, indus, presenter });
}
