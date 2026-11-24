import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { builtInVoice, voiceEngine, voiceLanguage } from "@/lib/media/builtin-voices";
import { waitingFootage } from "@/lib/media/footage-queue";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

// How many voiceovers wait for the worker's built-in voice, and how many posts
// wait to be edited from footage. The worker asks this first, so it only
// installs the voice or the speech recognition when there is work for it.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const [waiting, footage] = await Promise.all([waitingVoiceovers(admin, 20), waitingFootage(admin, 20)]);
  // The second engine is installed only when a waiting voiceover's brand has
  // chosen one of its voices for that post's language.
  let pocket = 0;
  const brandIds = [...new Set(waiting.map((w) => w.brand_id))];
  if (brandIds.length > 0) {
    const { data: kits } = await admin.from("brand_kits").select("*").in("brand_id", brandIds);
    const identityOf = new Map(((kits ?? []) as { brand_id: string; identity?: unknown }[]).map((k) => [k.brand_id, parseIdentity(k.identity)]));
    for (const work of waiting) {
      const identity = identityOf.get(work.brand_id) ?? parseIdentity(null);
      const chosen = builtInVoice(voiceLanguage(work.language) === "Hindi" ? identity.builtInVoiceHindi : identity.builtInVoice, work.language);
      if (voiceEngine(chosen.spec) === "pocket") pocket += 1;
    }
  }
  return NextResponse.json({ waiting: waiting.length, footage: footage.length, pocket });
}
