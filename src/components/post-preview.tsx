"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PostPreviewData } from "@/app/api/content/[id]/preview/route";

// A post opened in place in a list: its video (or slide images) and its
// words, loaded only when opened so long lists stay fast. `children` are
// shown inside the opened area (for example a box for a rewrite note).
// `stamp` (for example the post's status) reloads an open preview when it
// changes, so an approved post no longer shows what it showed before.
export function PostPreview({ id, label = "Preview", children, stamp }: { id: string; label?: string; children?: ReactNode; stamp?: string }) {
  const [data, setData] = useState<PostPreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/content/${id}/preview`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 404 ? "This post is no longer here." : `Could not load the preview (HTTP ${res.status}).`);
      setData((await res.json()) as PostPreviewData);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the preview.");
    } finally {
      setLoading(false);
    }
  }

  const box = useRef<HTMLDetailsElement>(null);
  const seen = useRef(stamp);
  useEffect(() => {
    if (seen.current === stamp) return;
    seen.current = stamp;
    if (box.current?.open) void load();
    else setData(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  return (
    <details
      ref={box}
      className="group mt-2 w-full basis-full"
      onToggle={(e) => {
        // Loaded each time it is opened: the video may have been made meanwhile.
        if ((e.currentTarget as HTMLDetailsElement).open && !loading) void load();
      }}
    >
      <summary className="inline-flex cursor-pointer select-none items-center gap-1 text-sm font-medium text-accent">
        <span className="inline-block transition-transform group-open:rotate-90" aria-hidden>
          ▸
        </span>
        {label}
      </summary>
      <div className="mt-3 rounded-lg border border-border bg-surface-2/40 p-3">
        {loading && <p className="hint">Loading…</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
        {data && <PreviewBody data={data} />}
        {children && <div className="mt-3 border-t border-border pt-3">{children}</div>}
      </div>
    </details>
  );
}

function PreviewBody({ data }: { data: PostPreviewData }) {
  const building = ["voicing", "voiced", "rendering"].includes(String(data.renderStatus ?? "")) || data.slidesStatus === "pending" || data.slidesStatus === "rendering";
  return (
    <div className="flex flex-col gap-4 sm:flex-row">
      <div className="shrink-0 sm:w-56">
        {data.videoId ? (
          <video controls preload="none" playsInline className="aspect-[9/16] w-full rounded-lg border border-border bg-black object-contain" src={`/api/media/${data.videoId}`} poster={data.coverId ? `/api/media/${data.coverId}` : undefined} />
        ) : data.slideIds.length === 0 ? (
          <div className="flex aspect-[9/16] w-full items-center justify-center rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted">
            {building || data.status === "approved" ? "The video is being made (usually within 30 minutes). It appears here when it is finished." : "The video is made after you approve the script."}
          </div>
        ) : null}
        {!data.videoId && data.voiceId && <audio controls preload="none" className="mt-2 w-full" src={`/api/media/${data.voiceId}`} />}
        {data.slideIds.length > 0 && (
          <div className={`grid grid-cols-3 gap-1.5 ${data.videoId ? "mt-2" : ""}`}>
            {data.slideIds.map((slide, i) => (
              <a key={slide} href={`/api/media/${slide}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/media/${slide}`} alt={`Slide ${i + 1} of ${data.slideIds.length}`} className="aspect-[4/5] w-full object-cover" loading="lazy" />
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-3 text-sm">
        {data.hook && (
          <div>
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Hook</p>
            <p className="font-medium">{data.hook}</p>
          </div>
        )}
        {data.script && (
          <div>
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">{data.format === "carousel" || data.format === "image" ? "Slides" : "Script"}</p>
            <p className="max-h-80 overflow-y-auto whitespace-pre-wrap leading-relaxed">{data.script}</p>
          </div>
        )}
        {data.caption && (
          <div>
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Caption</p>
            <p className="whitespace-pre-wrap">{data.caption}</p>
          </div>
        )}
        {data.hashtags.length > 0 && <p className="text-muted">{data.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}</p>}
        {data.summary && (
          <div>
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Review</p>
            <p className="hint">{data.summary}</p>
          </div>
        )}
      </div>
    </div>
  );
}
