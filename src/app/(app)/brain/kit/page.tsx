import type { Metadata } from "next";
import { BrainNav } from "@/components/brain-nav";
import { BrandKitEditor } from "@/components/brand-kit-editor";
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
      <BrandKitEditor kit={kit} images={images} audio={audio} musicReady={musicReady} identityReady={identityReady} canEdit={brand.role === "owner"} />
    </div>
  );
}
