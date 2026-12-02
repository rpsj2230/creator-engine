import type { Metadata } from "next";
import Link from "@/components/app-link";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { NewPostForm } from "@/components/new-post-form";
import { dateInZone } from "@/lib/content/posting-schedule";
import { SYSTEM_TAGS } from "@/lib/media/system-media";

export const metadata: Metadata = { title: "New post" };

// One post on its own: a campaign is optional.
export default async function NewPostPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) {
    return (
      <div className="max-w-3xl">
        <h1 className="mb-4 text-2xl font-bold">New post</h1>
        <p className="hint card">You do not have permission to add posts.</p>
      </div>
    );
  }
  const supabase = await createClient();
  const today = dateInZone(new Date(), brand.timezone || "Asia/Kolkata");
  const [{ data: campaignRows }, { data: mediaRows }] = await Promise.all([
    supabase.from("campaigns").select("id, name, ends_on").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(50),
    supabase.from("media_assets").select("id, title, kind, tags").eq("brand_id", brand.id).in("kind", ["image", "video"]).order("created_at", { ascending: false }).limit(80),
  ]);
  const campaigns = ((campaignRows ?? []) as { id: string; name: string; ends_on: string | null }[]).filter((c) => !c.ends_on || c.ends_on >= today).map(({ id, name }) => ({ id, name }));
  // The owner's own photos and clips: not the app's own videos, covers, slides or brand kit, nor reference pictures.
  const media = ((mediaRows ?? []) as { id: string; title: string | null; kind: string; tags: string[] | null }[])
    .filter((m) => !(m.tags ?? []).some((t) => SYSTEM_TAGS.includes(t) || t === "reference"))
    .slice(0, 24)
    .map((m) => ({ id: m.id, title: m.title ?? "", kind: m.kind }));
  const when = (["next", "today", "date", "none"].includes(params.when ?? "") ? params.when : "next") as "next" | "today" | "date" | "none";
  const campaignId = params.campaign && campaigns.some((c) => c.id === params.campaign) ? params.campaign : "";

  return (
    <div className="max-w-3xl">
      <Link href="/content" className="hint">← Posts</Link>
      <h1 className="mb-1 mt-2 text-2xl font-bold">New post</h1>
      <p className="hint mb-5">
        One post on its own, when you want it. A campaign is optional. Add references (links, screenshots, examples) so the post comes out the way you
        have in mind.
      </p>
      <NewPostForm campaigns={campaigns} media={media} today={today} defaults={{ when, campaignId }} isOwner={brand.role === "owner"} />
    </div>
  );
}
