"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { saveVisualPhrases } from "@/app/row-actions";
import { showActionToast } from "./action-toast";
import type { PostPreviewData } from "@/app/api/content/[id]/preview/route";
import { scriptStats, scriptStatsText } from "@/lib/content/script-stats";
import { FORMAT_LABEL } from "@/lib/content/labels";

// A long YouTube video is landscape; every other video is vertical.
const frame = (format: string | null | undefined) => (format === "long_video" ? "aspect-video" : "aspect-[9/16]");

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

// The video, or its cover with the reason it cannot be played right now.
// A video the browser cannot load says so instead of sitting there silently.
function PreviewVideo({ data }: { data: PostPreviewData }) {
  const [failed, setFailed] = useState(false);
  const poster = data.coverId ? `/api/media/${data.coverId}` : undefined;
  const blocked = data.paused || failed;
  return (
    <div>
      {blocked ? (
        poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={poster} alt="The video's cover" className={`${frame(data.format)} w-full rounded-lg border border-border bg-black object-contain`} />
        ) : (
          <div className={`${frame(data.format)} w-full rounded-lg border border-border bg-black`} />
        )
      ) : (
        <video controls preload="none" playsInline className={`${frame(data.format)} w-full rounded-lg border border-border bg-black object-contain`} src={`/api/media/${data.previewId ?? data.videoId}`} poster={poster} onError={() => setFailed(true)} />
      )}
      {data.remaking && <p className="mt-1.5 text-xs text-muted">A new video is being made for the latest script; this is the previous version.</p>}
      {data.paused ? (
        <p className="mt-1.5 text-xs text-muted">{data.paused}</p>
      ) : failed ? (
        <p className="mt-1.5 text-xs text-muted">
          This video could not be loaded just now{data.remaking ? " (it is being replaced by the new one)" : ""}. Try again in a few minutes, or{" "}
          <a href={`/content/${data.id}`} className="text-accent">
            open the post
          </a>
          .
        </p>
      ) : null}
    </div>
  );
}

function PreviewBody({ data }: { data: PostPreviewData }) {
  const building = ["voicing", "voiced", "rendering"].includes(String(data.renderStatus ?? "")) || data.slidesStatus === "pending" || data.slidesStatus === "rendering";
  // A long script opens in a scrolling box; one click shows all of it.
  const [whole, setWhole] = useState(false);
  const stats = scriptStats(data.script);
  const long = stats.words > 250;
  const spoken = data.format !== "carousel" && data.format !== "image";
  return (
    <div className="flex flex-col gap-4 sm:flex-row">
      <div className={`shrink-0 ${data.format === "long_video" ? "sm:w-80" : "sm:w-56"}`}>
        {data.videoId ? (
          <PreviewVideo data={data} />
        ) : data.slideIds.length === 0 ? (
          <div className={`flex ${frame(data.format)} w-full items-center justify-center rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted`}>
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
        {data.checks.length > 0 && data.status !== "published" && <ClaimsToCheck checks={data.checks} />}
        {data.hook && (
          <div>
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Hook</p>
            <p className="font-medium">{data.hook}</p>
          </div>
        )}
        {data.script && (
          <div>
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">{spoken ? "Script" : "Slides"}</p>
            {spoken && (
              <p className="mb-1 text-xs text-muted">
                {[FORMAT_LABEL[data.format ?? ""] ?? "", scriptStatsText(data.script)].filter(Boolean).join(" · ")}
              </p>
            )}
            <div className={`whitespace-pre-wrap leading-relaxed ${whole ? "" : "max-h-80 overflow-y-auto"}`}>
              {data.script.split("\n").map((line, i) =>
                /^\s*Chapter:/i.test(line) ? (
                  <p key={i} className="mt-3 font-semibold">{line.trim()}</p>
                ) : (
                  <p key={i}>{line || "\u00a0"}</p>
                ),
              )}
            </div>
            {long && (
              <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" onClick={() => setWhole((v) => !v)}>
                {whole ? "Show less" : `Show the whole script (${stats.words.toLocaleString("en-US")} words)`}
              </button>
            )}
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
        {(data.format === "short_video" || data.format === "long_video") && <PicturePlan data={data} />}
      </div>
    </div>
  );
}

// What the script states that should be checked before approving, each with
// where to check it (listed by ChatGPT with the script). The app cannot tell
// whether a statement is true: the owner checks, then approves or edits.
function ClaimsToCheck({ checks }: { checks: PostPreviewData["checks"] }) {
  return (
    <div className="rounded-lg border border-warn px-3 py-2">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-warn">Check before approving ({checks.length})</p>
      <ul className="space-y-1.5">
        {checks.map((c) => (
          <li key={c.claim}>
            <span className="font-medium">{c.claim}</span>
            {c.verify && <span className="hint block">Check: {c.verify}</span>}
          </li>
        ))}
      </ul>
      <p className="hint mt-1.5">Listed by ChatGPT with the script. If something is wrong or out of date, change the words on the post before approving.</p>
    </div>
  );
}

// The pictures planned for the video: the search phrases that find each
// scene's stock clip (ChatGPT's, or the owner's own), editable until the post
// is published, and the owner's photos and clips attached to the post.
function PicturePlan({ data }: { data: PostPreviewData }) {
  const [phrases, setPhrases] = useState(data.phrases);
  const [by, setBy] = useState(data.phrasesBy);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(data.phrases.join("\n"));
  const [pending, startTransition] = useTransition();
  const editable = data.status !== "published";
  const save = () =>
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof saveVisualPhrases>>;
      try {
        result = await saveVisualPhrases(data.id, text);
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      showActionToast(result.ok, result.message);
      if (result.ok) {
        setPhrases(result.phrases ?? []);
        setBy("owner");
        setEditing(false);
      }
    });
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <p className="flex-1 text-xs font-semibold uppercase tracking-wide text-muted">Picture plan</p>
        {editable && !editing && (
          <button type="button" className="text-xs font-medium text-accent hover:underline" onClick={() => setEditing(true)}>
            {phrases.length ? "Edit phrases" : "Add phrases"}
          </button>
        )}
      </div>
      {data.ownMedia.length > 0 && (
        <div className="mb-2">
          <p className="hint mb-1">Your photos and clips used ({data.ownMedia.length}), each once:</p>
          <ul className="flex flex-wrap gap-2">
            {data.ownMedia.map((m) => (
              <li key={m.id} className="flex items-center gap-1.5 rounded border border-border px-1.5 py-1 text-xs">
                {m.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/media/${m.id}`} alt="" className="h-8 w-8 rounded object-cover" loading="lazy" />
                ) : (
                  <span className="badge">Clip</span>
                )}
                <span className="max-w-40 truncate">{m.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {editing ? (
        <div className="space-y-2">
          <label className="hint block" htmlFor={`phrases-${data.id}`}>One search phrase per line, 2 to 5 concrete words, in the order the script needs them (for example: singapore mrt train crowd).</label>
          <textarea id={`phrases-${data.id}`} className="input text-xs" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" className="btn min-h-9 px-3" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save phrases"}</button>
            <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => { setText(phrases.join("\n")); setEditing(false); }}>Cancel</button>
          </div>
        </div>
      ) : phrases.length > 0 ? (
        <>
          <p className="hint mb-1">Stock clips are searched with these phrases{by === "owner" ? " (yours)" : by === "chat" ? " (from ChatGPT)" : ""}; each scene takes the one closest to what it says:</p>
          <ul className="flex flex-wrap gap-1.5">
            {phrases.map((p) => (
              <li key={p} className="badge">{p}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="hint">No search phrases: each scene&apos;s stock clip is found from its own words{data.format === "carousel" ? "" : ", and lists become whiteboard pointers"}. Add phrases to steer it.</p>
      )}
    </div>
  );
}
