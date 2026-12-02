import Link from "@/components/app-link";
import { coverFacts, readKeptCovers } from "@/lib/brand-kit/cover-data";
import { coverStamp, keptCoversCurrent, type KeptCovers } from "@/lib/brand-kit/covers";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import type { Metadata } from "next";
import { BrainNav } from "@/components/brain-nav";
import { BrandKitEditor } from "@/components/brand-kit-editor";
import { VideoStylePreview } from "@/components/video-style-preview";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { columnReady, tableReady } from "@/lib/guard";
import { DEFAULT_KIT, type BrandKit } from "@/lib/brand-kit/kit";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Brand Kit" };

export default async function BrandKitPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  if (!(await tableReady(supabase, "brand_kits"))) {
    return (
      <div>
        <h1 className="mb-4 text-2xl font-bold">Brand Brain: Brand Kit</h1>
        <BrainNav current="/brain/kit" />
        <div role="alert" className="card border-warn">
          <p className="text-sm">This needs database migration <code>0013_brand_kit.sql</code>, which has not been applied yet.</p>
        </div>
      </div>
    );
  }

  const [kitR, imagesR, audioR, musicReady, identityReady] = await Promise.all([
    supabase.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
    supabase.from("media_assets").select("id, title").eq("brand_id", brand.id).eq("kind", "image").order("created_at", { ascending: false }).limit(200),
    supabase.from("media_assets").select("id, title").eq("brand_id", brand.id).eq("kind", "audio").order("created_at", { ascending: false }).limit(200),
    columnReady(supabase, "brand_kits", "music_preset"),
    columnReady(supabase, "brand_kits", "identity"),
  ]);
  const kit: BrandKit = { brand_id: brand.id, ...DEFAULT_KIT, ...(kitR.data ?? {}) } as BrandKit;
  const images = (imagesR.data ?? []) as { id: string; title: string }[];
  const audio = (audioR.data ?? []) as { id: string; title: string }[];
  // The channel covers are part of the kit: whether a set is kept here, and
  // whether it still matches the kit as it is now.
  const coversReady = adminConfigured();
  let keptCovers: KeptCovers | null = null;
  let coversCurrent = false;
  let coverVersion = "";
  if (coversReady) {
    try {
      const admin = createAdminClient();
      const [facts, kept] = await Promise.all([coverFacts(supabase, admin, { id: brand.id, name: brand.name }), readKeptCovers(admin, brand.id)]);
      const stamp = coverStamp(facts.settings.style, facts.text, facts.colors, facts.logoAssetId);
      keptCovers = kept;
      coversCurrent = keptCoversCurrent(kept, stamp);
      coverVersion = encodeURIComponent(stamp.slice(0, 300));
    } catch {
      // The covers are an extra on this page; the kit itself still opens.
    }
  }

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: Brand Kit</h1>
      <BrainNav current="/brain/kit" />
      <Flash {...flash} />
      <p className="hint mb-6">
        Everything that makes {brand.name} recognisable: logos, colours, fonts, music, voice, the words you use and avoid, your hashtags and sign-off. Each part is applied automatically to what the system makes.
        Change it here and all new media follows. These are your content colours, separate from this app&apos;s own interface.
      </p>
      {images.length === 0 && (
        <p className="hint card mb-4">
          Upload your logo and cover to the <a href="/brain/media" className="text-accent">media library</a> first, then pick them here.
        </p>
      )}
      <section className="card mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">Channel covers and profile texts</h2>
            <p className="hint mt-1">
              Everything a channel asks for when you set up its profile: a banner for YouTube, a cover for Facebook, headers for X and
              LinkedIn, a profile picture, Instagram highlight covers and the logo for Google, all drawn from this kit so they match,
              and the description, bio and keywords for each channel, written from it.{" "}
              {keptCovers
                ? `${Object.keys(keptCovers.files).length} are kept in this kit${coversCurrent ? "" : ", but the kit has changed since: keep them again to update them"}.`
                : "They are not kept in this kit yet."}
            </p>
          </div>
          <Link href="/brain/kit/covers" className={keptCovers && coversCurrent ? "btn-secondary" : "btn"}>
            {keptCovers ? "Open covers and texts" : "Make covers and texts"}
          </Link>
        </div>
        {coversReady && (
          <Link href="/brain/kit/covers" className="mt-3 block">
            {/* Drawn by this app for the signed-in member; shown as it will be uploaded. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/brand/cover/facebook?v=${coverVersion}`} alt={`Facebook cover for ${brand.name}`} width={1640} height={624} loading="lazy" className="h-auto w-full rounded-lg border border-border" />
          </Link>
        )}
      </section>
      <section className="card mb-6">
        <h2 className="font-semibold">Video style</h2>
        <p className="hint mt-1 mb-4">
          Every video uses this style, drawn in this kit&apos;s colours: the cover (also the title that opens each video) with the key word
          boxed in your accent colour, and teacher-style explainer boards for technical points: a number, steps, a flow, a comparison,
          a term and its meaning. Change the accent, text or background colour below and new videos follow. Fonts: Anton for big words,
          Inter for the rest (both free to use).
        </p>
        <VideoStylePreview accent={kit.accent_color} text={kit.text_color} background={kit.background_color} />
      </section>
      <BrandKitEditor kit={kit} images={images} audio={audio} musicReady={musicReady} identityReady={identityReady} canEdit={brand.role === "owner"} />
    </div>
  );
}
