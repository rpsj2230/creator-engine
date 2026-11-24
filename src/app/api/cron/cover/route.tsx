import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { coverImage, keepCoversInKit } from "@/lib/brand-kit/cover-data";
import { renderCover } from "@/lib/brand-kit/cover-render";
import { coverSpec, coverStyle, coverText, coverTheme, EMPTY_COVER_SETTINGS, isCoverKey } from "@/lib/brand-kit/covers";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

// Draws a cover for the first brand, for checking the designs without a
// browser session: "?platform=youtube&style=midnight". Needs the worker
// password. "?sample=1" draws with sample words and no database.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const platform = q.get("platform") ?? "youtube";
  if (!isCoverKey(platform)) return NextResponse.json({ error: "Unknown cover" }, { status: 404 });
  const topic = /^[0-2]$/.test(q.get("t") ?? "") ? Number(q.get("t")) : null;
  try {
    if (q.get("sample") === "1") {
      const text = coverText({ ...EMPTY_COVER_SETTINGS, note: q.get("note") ?? "" }, { name: q.get("name") ?? "The Sample Brand", tagline: q.get("line") ?? "Practical AI and automation for people building a life abroad.", handle: q.get("handle") ?? "@samplebrand", pillars: ["AI and automation", "Life abroad", "Money habits"] });
      let logo: string | null = null;
      const from = q.get("logo");
      // A logo to draw with, fetched from this app's own public address only.
      if (from && from.startsWith(`${request.nextUrl.origin}/`)) {
        const res = await fetch(from);
        if (res.ok) logo = `data:${res.headers.get("content-type") ?? "image/png"};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
      }
      const colors = { background: q.get("bg") ? `#${q.get("bg")}` : null, accent: q.get("accent") ? `#${q.get("accent")}` : null, text: null, secondary: null };
      return await renderCover({ spec: coverSpec(platform), theme: coverTheme(coverStyle(q.get("style")), colors), text, logo, topic: topic !== null ? (text.topics[topic] ?? null) : null });
    }
    if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
    const admin = createAdminClient();
    const { data: brands } = await admin.from("brands").select("id, name").order("created_at").limit(1);
    const brand = brands?.[0] as { id: string; name: string } | undefined;
    if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });
    // "?profiles=1": the profile texts. "&write=kit" assembles them from the
    // Brand Kit and saves them; "&write=writer" has the brand's writer draft them.
    if (q.get("profiles") === "1") {
      const { draftProfiles, profilesFromKit, readProfiles, saveProfileTexts } = await import("@/lib/brand-kit/profile-data");
      const write = q.get("write");
      if (write === "writer") {
        const { data: owner } = await admin.from("brands").select("created_by").eq("id", brand.id).maybeSingle();
        const draft = await draftProfiles(admin, admin, brand, (owner as { created_by: string }).created_by);
        await saveProfileTexts(admin, brand.id, { texts: draft.texts, by: draft.by, model: draft.model }, null);
        return NextResponse.json({ by: draft.by, model: draft.model, fromWriter: draft.fromWriter, note: draft.note, texts: draft.texts });
      }
      if (write === "kit") {
        const texts = await profilesFromKit(admin, admin, brand);
        await saveProfileTexts(admin, brand.id, { texts, by: "kit" }, null);
        return NextResponse.json({ by: "kit", texts });
      }
      const stored = await readProfiles(admin, brand.id);
      return NextResponse.json(stored ?? { by: "kit (not saved)", texts: await profilesFromKit(admin, admin, brand) });
    }
    // "?keep=1": keep the whole set in the Brand Kit, as the page's button does.
    if (q.get("keep") === "1") return NextResponse.json({ brand: brand.name, ...(await keepCoversInKit(admin, brand, null)) });
    return await coverImage(admin, admin, brand, { key: platform, style: q.get("style"), topic });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The cover could not be drawn." }, { status: 500 });
  }
}
