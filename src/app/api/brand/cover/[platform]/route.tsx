import { NextResponse, type NextRequest } from "next/server";
import { getActiveBrand } from "@/lib/brand";
import { coverImage } from "@/lib/brand-kit/cover-data";
import { isCoverKey } from "@/lib/brand-kit/covers";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

// One cover image for the brand the signed-in person is working on, drawn
// from its Brand Kit. "?download=1" saves it as a file; "?style=" previews
// another design; "?t=0" (1, 2) draws a highlight cover for a topic.
export async function GET(request: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  if (!isCoverKey(platform)) return new NextResponse("Not found", { status: 404 });
  if (!adminConfigured()) return new NextResponse("The server is missing SUPABASE_SECRET_KEY.", { status: 503 });
  const brand = await getActiveBrand();
  const q = request.nextUrl.searchParams;
  const topic = q.has("t") && /^[0-2]$/.test(q.get("t") ?? "") ? Number(q.get("t")) : null;
  try {
    return await coverImage(await createClient(), createAdminClient(), { id: brand.id, name: brand.name }, { key: platform, style: q.get("style"), topic, download: q.get("download") === "1" });
  } catch (error) {
    return new NextResponse(`The cover could not be drawn: ${error instanceof Error ? error.message : "unknown error"}`, { status: 500 });
  }
}
