import { NextResponse, type NextRequest } from "next/server";
import { spokenScript } from "@/lib/media/scenes";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { prepareGeneratedUpload } from "@/lib/storage";
import type { VoiceJob } from "@/lib/media/render-job";

export const maxDuration = 60;

// Claims a post that needs an offline voiceover: one whose online voice attempt
// (Azure, then the free Edge engine) failed, leaving it with no voiceover. The
// Piper worker calls this, synthesizes the audio, and reports to voice-complete.
// Only reached when the worker runs with Piper enabled.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();

  const { data: candidate } = await admin
    .from("content_items")
    .select("id, brand_id, language, script, status")
    .eq("render_status", "failed")
    .is("voiceover_asset_id", null)
    .neq("status", "published")
    .order("updated_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!candidate) return NextResponse.json({ empty: true });

  // Claim it only if still failed and unvoiced, so two workers never collide.
  const { data: claimed } = await admin
    .from("content_items")
    .update({ render_status: "voicing", render_error: null })
    .eq("id", candidate.id)
    .eq("render_status", "failed")
    .is("voiceover_asset_id", null)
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

  const voiceJob: VoiceJob = {
    contentId: candidate.id,
    brandId: candidate.brand_id,
    language: candidate.language ?? "English",
    script: spokenScript(candidate.script),
    output,
  };
  return NextResponse.json({ voiceJob });
}
