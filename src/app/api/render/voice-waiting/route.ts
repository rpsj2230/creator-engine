import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { builtInVoice, needsSecondEngine, voiceEngine, voiceLanguage } from "@/lib/media/builtin-voices";
import { waitingFootage } from "@/lib/media/footage-queue";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

// How many voiceovers wait for the worker's built-in voice, and how many posts
// wait to be edited from footage (which may need a voice too, for a
// narration). The worker asks this first, so it only installs the voices or
// the speech recognition when there is work for them.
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
  const work = [...waiting, ...footage];
  const brandIds = [...new Set(work.map((w) => w.brand_id))];
  if (brandIds.length > 0) {
    const { data: kits } = await admin.from("brand_kits").select("*").in("brand_id", brandIds);
    const identityOf = new Map(((kits ?? []) as { brand_id: string; identity?: unknown }[]).map((k) => [k.brand_id, parseIdentity(k.identity)]));
    for (const one of work) {
      const identity = identityOf.get(one.brand_id) ?? parseIdentity(null);
      const chosen = builtInVoice(voiceLanguage(one.language) === "Hindi" ? identity.builtInVoiceHindi : identity.builtInVoice, one.language);
      if (needsSecondEngine(chosen.spec)) pocket += 1;
      if (voiceEngine(chosen.spec) === "indus") indus += 1;
    }
  }
  return NextResponse.json({ waiting: waiting.length, footage: footage.length, pocket, indus });
}
