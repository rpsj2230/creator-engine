import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { prepareGeneratedUpload } from "@/lib/storage";
import type { SlidesJob } from "@/lib/media/render-job";
import { parseSlides, type SlideTheme } from "@/lib/media/slides";
import { markFor, parseIdentity } from "@/lib/brand-kit/identity";

export const maxDuration = 60;

// Instagram shows at most 20 images in one carousel.
const MAX_SLIDES = 20;

// The render worker calls this to claim the next carousel or image post that is
// waiting for its slide images. It marks the post "rendering" and returns a
// self-contained job: what goes on each slide, the brand's look, and one upload
// destination per slide.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();

  // Before migration 0025 this query errors, and there is simply nothing to do.
  const { data: candidate, error } = await admin
    .from("content_items")
    .select("id, brand_id, pillar_id, title, format, language, hook, script")
    .eq("slides_status", "pending")
    .order("updated_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error || !candidate) return NextResponse.json({ empty: true });

  // Claim it only if it is still waiting, so two workers never take the same post.
  const { data: claimed } = await admin
    .from("content_items")
    .update({ slides_status: "rendering", slides_error: null })
    .eq("id", candidate.id)
    .eq("slides_status", "pending")
    .select("id")
    .maybeSingle();
  if (!claimed) return NextResponse.json({ empty: true });

  const fail = async (message: string) => {
    await admin.from("content_items").update({ slides_status: "failed", slides_error: message.slice(0, 500) }).eq("id", candidate.id);
    return NextResponse.json({ error: message }, { status: 200 });
  };

  // A video post with "Also make carousel slides": its slides are a carousel
  // made from the owner's slide text, or from the script's main points.
  const { isVideoFormat, slidesFromScript } = await import("@/lib/media/extra-slides-core");
  let slides = parseSlides(candidate.format, candidate.hook ?? "", candidate.script ?? "").slice(0, MAX_SLIDES);
  if (slides.length === 0 && isVideoFormat(candidate.format)) {
    const { readExtraSlides } = await import("@/lib/media/extra-slides");
    const extra = (await readExtraSlides(admin, [candidate.id])).get(candidate.id);
    if (extra?.on) {
      const text = extra.text ?? slidesFromScript({ title: candidate.title ?? "", hook: candidate.hook ?? "", script: candidate.script ?? "" });
      slides = parseSlides("carousel", candidate.hook ?? "", text).slice(0, MAX_SLIDES);
    }
  }
  if (slides.length === 0) return fail("There are no words to put on a slide yet. Write the post first.");

  const [{ data: kit }, { data: brand }, { data: pillar }] = await Promise.all([
    admin.from("brand_kits").select("*").eq("brand_id", candidate.brand_id).maybeSingle(),
    admin.from("brands").select("name").eq("id", candidate.brand_id).maybeSingle(),
    candidate.pillar_id ? admin.from("content_pillars").select("name").eq("id", candidate.pillar_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const handle = typeof kit?.handle === "string" && kit.handle.trim() ? kit.handle.trim() : (brand?.name ?? "");
  const identity = parseIdentity(kit?.identity);
  const theme: SlideTheme = {
    background: kit?.background_color ?? "#04050c",
    secondary: identity.secondaryColor,
    accent: kit?.accent_color ?? "#38bdf8",
    text: kit?.text_color ?? "#ffffff",
    font: kit?.heading_font ?? "Inter",
    label: typeof pillar?.name === "string" ? pillar.name : "",
    handle,
    tagline: typeof kit?.tagline === "string" ? kit.tagline : "",
    language: candidate.language ?? "English",
  };

  const stamp = Date.now().toString(36);
  const outputs: SlidesJob["outputs"] = [];
  try {
    for (const slide of slides) {
      outputs.push(await prepareGeneratedUpload(admin, candidate.brand_id, `slide-${candidate.id}-${stamp}-${String(slide.index + 1).padStart(2, "0")}.jpg`, "image/jpeg"));
    }
  } catch (uploadError) {
    return fail(uploadError instanceof Error ? uploadError.message : "Could not prepare the upload destination.");
  }

  // The watermark, or failing that the logo, goes in the corner of every slide.
  // The logo made for this kind of background is used when the kit has one.
  const markId = kit?.watermark_enabled !== false ? markFor(theme.background, identity, { watermark_asset_id: kit?.watermark_asset_id as string | null, logo_asset_id: kit?.logo_asset_id as string | null }) : null;
  const job: SlidesJob = {
    contentId: candidate.id,
    brandId: candidate.brand_id,
    theme,
    slides,
    watermark: markId ? { assetId: markId, scale: Number(kit?.watermark_scale ?? 0.14), opacity: Number(kit?.watermark_opacity ?? 0.85) } : null,
    outputs,
  };
  return NextResponse.json({ slidesJob: job });
}
