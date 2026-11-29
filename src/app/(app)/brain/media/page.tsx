import { ClipLibrary } from "@/components/clip-library";
import type { Metadata } from "next";
import { addTextAsset } from "@/app/library-actions";
import { BrainNav } from "@/components/brain-nav";
import { MediaUploader } from "@/components/media-uploader";
import { MediaLibrary } from "@/components/media-library";
import { AutoTagAll } from "@/components/auto-tag";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import type { MediaAsset } from "@/lib/campaigns/types";
import { FOOTAGE_CONTEXT_MAX, FOOTAGE_MODES } from "@/lib/media/footage-narration";
import { isSystemMade } from "@/lib/media/system-media";
import { BUILT_IN_STORAGE, libraryItems, storageKeyOf, storageLabel, type StorageTarget } from "@/lib/media/library-view";

// Describing a file may try several AI models in turn.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Media library" };

export default async function LibraryPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  if (!(await tableReady(supabase, "media_assets"))) {
    return (
      <div className="max-w-2xl">
        <h1 className="mb-4 text-2xl font-bold">Media &amp; knowledge library</h1>
        <div role="alert" className="card border-warn">
          <p className="text-sm">This feature needs database migration <code>0007_campaigns_and_media.sql</code>, which has not been applied yet. Run it in Supabase and this page will come to life.</p>
        </div>
      </div>
    );
  }

  const { data, error } = await supabase
    .from("media_assets")
    .select("id, kind, title, description, storage_path, storage_target_id, body, mime_type, size_bytes, tags, created_at, brand_id, pillar_id")
    .eq("brand_id", brand.id)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const assets = (data ?? []) as MediaAsset[];
  const editable = canEdit(brand.role);
  const isOwner = brand.role === "owner";

  // Where files are kept, by the names given on the Storage page, and which
  // slides belong to which post, so a post's slides show as one item.
  const [{ data: targetRows }, { data: slideRows }] = await Promise.all([
    supabase.from("storage_targets").select("id, name, provider").eq("brand_id", brand.id),
    supabase.from("content_items").select("id, title, slide_asset_ids").eq("brand_id", brand.id).neq("slide_asset_ids", "{}").limit(200),
  ]);
  const targets = (targetRows ?? []) as StorageTarget[];
  const owners = ((slideRows ?? []) as { id: string; title: string; slide_asset_ids: string[] | null }[])
    .filter((row) => Array.isArray(row.slide_asset_ids) && row.slide_asset_ids.length > 0)
    .map((row) => ({ postId: row.id, title: `Slides: ${row.title}`, order: row.slide_asset_ids as string[] }));
  const items = libraryItems(
    assets.map((a) => ({ id: a.id, kind: a.kind, title: a.title, description: a.description, tags: a.tags ?? [], size: a.size_bytes, createdAt: a.created_at, mime: a.mime_type, body: a.body ? a.body.slice(0, 4000) : null, storage_path: a.storage_path, storage_target_id: a.storage_target_id })),
    owners,
  );
  // Every place files can be: the built-in storage and each connected one
  // (even before it holds anything), and any place an existing file is in.
  const storageKeys = [...new Set([BUILT_IN_STORAGE, ...targets.map((t) => `target:${t.id}`), ...assets.map((a) => storageKeyOf(a))])];
  const storages = storageKeys.map((key) => ({ key, label: storageLabel(key, targets) })).sort((a, b) => (a.key === BUILT_IN_STORAGE ? -1 : b.key === BUILT_IN_STORAGE ? 1 : a.label.localeCompare(b.label)));

  const byKind = (k: string) => assets.filter((a) => a.kind === k).length;
  // The stock clip library (clips your kept videos used).
  const clipLibrary = await import("@/lib/media/clip-library").then((m) => m.readClipLibrary(supabase, brand.id)).catch(() => null);

  return (
    <div>
      <h1 className="text-2xl font-bold">Media &amp; knowledge library</h1>
      <p className="hint mb-4 mt-1">
        Your photos, videos, audio and notes for {brand.name}. Upload once; reuse across any campaign.
        {assets.length > 0 && ` · ${assets.length} files (${byKind("image")} images, ${byKind("video")} videos, ${byKind("text")} notes); a post's slides show as one item`}
      </p>
      <BrainNav current="/brain/media" />
      <Flash {...flash} />

      {editable && (
        <details className="card mb-4 p-0" open={assets.length === 0}>
          <summary className="cursor-pointer px-4 py-3 font-semibold">Add photos, videos, audio or a note</summary>
          <div className="space-y-4 border-t border-border p-4">
            {isOwner && (
              <p className="hint">
                <span className="font-medium text-text">Your own footage can be edited for you.</span> Upload a video you recorded, then open it
                below and choose “Make a short from this video”. If you are speaking in it, the pauses, false starts and repeats are cut out
                and captions follow your words. If nobody speaks, or you choose “Watch it and narrate”, an AI model looks at the clips and a
                voiceover is written from what it sees and from what you say about the video. The result waits for your approval.
              </p>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <MediaUploader />
              <form action={addTextAsset} className="space-y-3 rounded-lg border border-border p-4">
                <h2 className="font-semibold">Add a note or script</h2>
                <p className="hint">Rough ideas, scripts, facts or context an agent can use.</p>
                <div>
                  <label className="label" htmlFor="title">Title</label>
                  <input className="input" id="title" name="title" required minLength={2} maxLength={200} />
                </div>
                <div>
                  <label className="label" htmlFor="body">Text</label>
                  <textarea className="input" id="body" name="body" rows={4} required minLength={3} maxLength={20000} />
                </div>
                <div>
                  <label className="label" htmlFor="tags">Tags (optional)</label>
                  <input className="input" id="tags" name="tags" placeholder="singapore, cost-of-living" maxLength={400} />
                </div>
                <button className="btn-secondary">Add note</button>
              </form>
            </div>
          </div>
        </details>
      )}

      {assets.length === 0 ? (
        <p className="hint card">Nothing in the library yet. Upload your first photos or clips above.</p>
      ) : (
        <>
        {editable && (
          <AutoTagAll
            items={assets
              .filter((a) => (a.kind === "image" || a.kind === "video") && !a.description?.trim() && !isSystemMade(a.tags))
              .map((a) => ({ id: a.id, kind: a.kind as "image" | "video", title: a.title }))}
          />
        )}
        <MediaLibrary items={items} storages={storages} editable={editable} isOwner={isOwner} footageModes={FOOTAGE_MODES} footageContextMax={FOOTAGE_CONTEXT_MAX} />
        </>
      )}
      {clipLibrary && (
        <ClipLibrary
          clips={clipLibrary.clips}
          blocked={[...clipLibrary.blocked].map(([id, b]) => ({ id, title: b.title, at: b.at }))}
          pending={clipLibrary.pending}
          editable={editable}
        />
      )}
    </div>
  );
}
