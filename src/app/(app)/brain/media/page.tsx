import type { Metadata } from "next";
import { FileText, Film, Music, StickyNote } from "lucide-react";
import { addTextAsset, deleteAsset, makeShortFromFootage, updateAssetMeta } from "@/app/library-actions";
import { BrainNav } from "@/components/brain-nav";
import { MediaUploader } from "@/components/media-uploader";
import { AutoTagAll, AutoTagButton } from "@/components/auto-tag";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { tableReady } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";
import { ASSET_KIND_LABEL, formatBytes, type MediaAsset } from "@/lib/campaigns/types";
import { FOOTAGE_CONTEXT_MAX, FOOTAGE_MODES } from "@/lib/media/footage-narration";
import { isSystemMade } from "@/lib/media/system-media";
import { VIDEO_TAG } from "@/lib/media/system-media";

// Describing a file may try several AI models in turn.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Media library" };

const KIND_ICON = { video: Film, audio: Music, document: FileText, text: StickyNote } as const;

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

  // Signed thumbnails for images (the bucket is private).
  // Thumbnails load through the authenticated media route, whatever the storage.
  const thumbs = new Map(assets.filter((a) => a.kind === "image" && a.storage_path).map((a) => [a.storage_path!, `/api/media/${a.id}`]));

  const byKind = (k: string) => assets.filter((a) => a.kind === k).length;

  return (
    <div>
      <h1 className="text-2xl font-bold">Media &amp; knowledge library</h1>
      <p className="hint mb-4 mt-1">
        Your photos, videos, audio and notes for {brand.name}. Upload once; reuse across any campaign.
        {assets.length > 0 && ` · ${assets.length} items (${byKind("image")} images, ${byKind("video")} videos, ${byKind("text")} notes)`}
      </p>
      <BrainNav current="/brain/media" />
      <Flash {...flash} />

      {isOwner && (
        <p className="hint card mb-4">
          <span className="font-medium text-text">Your own footage can be edited for you.</span> Upload a video you recorded, then open “Make a short
          from this video” on it. If you are speaking in it, the pauses, false starts and repeats are cut out, the strongest
          sentences are kept in order, and captions follow your words. If nobody speaks, or you choose “Watch it and narrate”, an
          AI model looks at the clips, a voiceover is written from what it sees and from what you say about the video, and the
          voice chosen in Settings reads it. Either way the clips are saved to this library, your watermark and music are added,
          and the result waits for your approval.
        </p>
      )}

      {editable && (
        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          <MediaUploader />
          <form action={addTextAsset} className="card space-y-3">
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
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {assets.map((asset) => {
            const Icon = KIND_ICON[asset.kind as keyof typeof KIND_ICON];
            const thumb = asset.storage_path ? thumbs.get(asset.storage_path) : undefined;
            return (
              <li key={asset.id} className="card overflow-hidden p-0">
                <div className="flex aspect-video items-center justify-center bg-surface-2">
                  {thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt={asset.title} className="h-full w-full object-cover" />
                  ) : asset.kind === "text" ? (
                    <p className="line-clamp-4 p-3 text-xs text-muted">{asset.body}</p>
                  ) : (
                    Icon && <Icon className="h-8 w-8 text-muted" />
                  )}
                </div>
                <div className="p-3">
                  <p className="truncate text-sm font-medium" title={asset.title}>{asset.title}</p>
                  <p className="hint mt-0.5 flex items-center gap-1.5">
                    <span className="badge">{ASSET_KIND_LABEL[asset.kind]}</span>
                    {asset.size_bytes ? formatBytes(asset.size_bytes) : null}
                  </p>
                  {asset.description && <p className="mt-1 line-clamp-3 text-xs">{asset.description}</p>}
                  {asset.tags.length > 0 && <p className="hint mt-1 line-clamp-2">{asset.tags.map((t) => `#${t}`).join(" ")}</p>}
                  {editable && (asset.kind === "image" || asset.kind === "video") && <AutoTagButton item={{ id: asset.id, kind: asset.kind }} />}
                  {isOwner && asset.kind === "video" && !asset.tags.includes(VIDEO_TAG) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-medium text-accent">Make a short from this video</summary>
                      <form action={makeShortFromFootage} className="mt-2 space-y-2">
                        <input type="hidden" name="id" value={asset.id} />
                        <label className="label text-xs" htmlFor={`mode-${asset.id}`}>How should it be edited?</label>
                        <select className="input text-xs" id={`mode-${asset.id}`} name="mode" defaultValue="auto">
                          {FOOTAGE_MODES.map((m) => (
                            <option key={m.key} value={m.key} title={m.note}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                        <label className="label text-xs" htmlFor={`context-${asset.id}`}>What is this video, and why did you record it? (optional)</label>
                        <textarea
                          className="input text-xs"
                          id={`context-${asset.id}`}
                          name="context"
                          rows={3}
                          maxLength={FOOTAGE_CONTEXT_MAX}
                          placeholder="For example: my morning routine before work in Singapore; I want to show how I plan the day in ten minutes."
                        />
                        <label className="label text-xs" htmlFor={`language-${asset.id}`}>Language of the voiceover and captions</label>
                        <select className="input text-xs" id={`language-${asset.id}`} name="language" defaultValue="">
                          <option value="">The brand&apos;s main language</option>
                          <option value="English">English</option>
                          <option value="Hindi">Hindi</option>
                        </select>
                        <button className="btn-secondary min-h-8 px-2 text-xs">Start editing</button>
                      </form>
                    </details>
                  )}
                  {editable && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-medium text-accent">Describe</summary>
                      <form action={updateAssetMeta} className="mt-2 space-y-2">
                        <input type="hidden" name="id" value={asset.id} />
                        <textarea className="input text-xs" name="description" rows={2} maxLength={1000} defaultValue={asset.description ?? ""} placeholder="What is in this? Where, when, who?" />
                        <input className="input text-xs" name="tags" maxLength={400} defaultValue={asset.tags.join(", ")} placeholder="tags, comma separated" />
                        <button className="btn-secondary min-h-8 px-2 text-xs">Save description</button>
                      </form>
                    </details>
                  )}
                  {editable && (
                    <form action={deleteAsset} className="mt-2">
                      <input type="hidden" name="id" value={asset.id} />
                      <button className="text-xs font-medium text-danger">Remove</button>
                    </form>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        </>
      )}
    </div>
  );
}
