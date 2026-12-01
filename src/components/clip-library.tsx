import { blockClip, unblockClip } from "@/app/clip-actions";
import type { LibraryClip } from "@/lib/media/clip-library-core";
import { InPlaceForm } from "./in-place-form";

// The stock clip library on the Media page: clips your kept videos used,
// with their tags, where they were used, and a way to block any of them.
export function ClipLibrary({ clips, blocked, pending, editable }: { clips: LibraryClip[]; blocked: { id: string; title: string; at: string }[]; pending: number; editable: boolean }) {
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric" });
  const source = (c: LibraryClip) => (c.source === "pixabay" ? "Pixabay" : c.source === "coverr" ? "Coverr" : "Pexels");
  return (
    <details className="card mt-6 p-0" open={clips.length > 0 && clips.length <= 24}>
      <summary className="cursor-pointer px-4 py-3">
        <span className="font-semibold">Stock clips</span>
        <span className="text-muted"> · {clips.length} saved{blocked.length ? ` · ${blocked.length} blocked` : ""}{pending ? ` · ${pending} waiting for their videos to be scheduled` : ""}</span>
      </summary>
      <div className="space-y-4 border-t border-border p-4">
        <p className="hint">
          The stock video clips your scheduled and published videos used. They are kept as a list, not as files (no storage used), labelled with the
          library&apos;s own tags, the search that found them and the sentence they showed. New videos use a saved clip first when it suits a scene,
          never one shown in either of the last two videos, and a clip not used for six months drops off. Clips from rejected or re-made videos never
          join. Block a clip and it is never used again.
        </p>
        {clips.length === 0 ? (
          <p className="hint">No saved clips yet. They appear here once a video with stock footage is scheduled or published.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {clips.map((c) => (
              <li key={c.clipId} className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
                {c.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.thumb} alt={c.tags.slice(0, 4).join(", ")} loading="lazy" className="aspect-video w-full rounded object-cover" />
                ) : (
                  <div className="grid aspect-video w-full place-items-center rounded bg-surface-2 text-xs text-muted">{source(c)} clip</div>
                )}
                <div className="flex flex-wrap gap-1">
                  {c.tags.slice(0, 8).map((t) => (
                    <span key={t} className="badge">{t}</span>
                  ))}
                </div>
                <p className="hint">
                  “{c.sentence.slice(0, 120)}{c.sentence.length > 120 ? "…" : ""}”
                </p>
                <p className="text-xs text-muted">
                  {source(c)} · searched as “{c.query}” · used {c.uses} time{c.uses === 1 ? "" : "s"}, last {day(c.lastUsed)} · in {c.posts.slice(0, 2).join("; ")}
                  {c.posts.length > 2 ? ` and ${c.posts.length - 2} more` : ""}
                </p>
                {c.url && (
                  <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
                    Watch the clip ↗
                  </a>
                )}
                {editable && (
                  <InPlaceForm action={blockClip} submitLabel="Block this clip" className="mt-auto">
                    <input type="hidden" name="clip" value={c.clipId} />
                    <input type="hidden" name="title" value={`${c.tags.slice(0, 4).join(", ")} (${source(c)})`} />
                  </InPlaceForm>
                )}
              </li>
            ))}
          </ul>
        )}
        {blocked.length > 0 && (
          <div>
            <h3 className="font-semibold">Blocked clips</h3>
            <ul className="mt-2 space-y-2 text-sm">
              {blocked.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1">{b.title || b.id}<span className="text-muted"> · blocked {day(b.at)}</span></span>
                  {editable && (
                    <InPlaceForm action={unblockClip} submitLabel="Unblock">
                      <input type="hidden" name="clip" value={b.id} />
                    </InPlaceForm>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
