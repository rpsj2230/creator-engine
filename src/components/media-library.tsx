"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FileText, Film, Images, Music, Play, Search, StickyNote, X } from "lucide-react";
import { deleteAsset, makeShortFromFootage, updateAssetMeta } from "@/app/library-actions";
import { AutoTagButton } from "@/components/auto-tag";
import { CATEGORY_LABEL, CATEGORY_ORDER, counts, formatSize, matches, restoreFilter, type LibraryCategory, type LibraryFile, type LibraryFilter, type LibraryItem } from "@/lib/media/library-view";

type Mode = { key: string; label: string; note: string };
type Props = {
  items: LibraryItem[];
  storages: { key: string; label: string }[];
  editable: boolean;
  isOwner: boolean;
  footageModes: Mode[];
  footageContextMax: number;
};

const src = (file: LibraryFile) => `/api/media/${file.id}`;

// A video's own first moments as its picture. The file is asked for only when
// the card comes into view, and only its opening, not the whole video.
function VideoThumb({ file }: { file: LibraryFile }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          watch.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className="relative h-full w-full">
      {visible && !failed ? (
        <video src={`${src(file)}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" onError={() => setFailed(true)} aria-label={file.title} />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Film className="h-7 w-7 text-muted" aria-hidden="true" />
        </div>
      )}
      <span className="absolute bottom-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white" aria-hidden="true">
        <Play className="h-3.5 w-3.5" />
      </span>
    </div>
  );
}

function Thumb({ item }: { item: LibraryItem }) {
  const first = item.files[0];
  if (item.category === "slides") {
    const shown = item.files.slice(0, 4);
    return (
      <div className="relative grid h-full w-full grid-cols-2 gap-0.5 bg-surface-2">
        {shown.map((file) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={file.id} src={src(file)} alt="" loading="lazy" className="h-full w-full object-cover" />
        ))}
        <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
          <Images className="h-3 w-3" aria-hidden="true" /> {item.files.length}
        </span>
      </div>
    );
  }
  if (first.kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src(first)} alt={first.title} loading="lazy" className="h-full w-full object-cover" />;
  }
  if (first.kind === "video") return <VideoThumb file={first} />;
  if (first.kind === "text") return <p className="line-clamp-5 h-full w-full overflow-hidden p-2.5 text-[11px] leading-4 text-muted">{first.body}</p>;
  const Icon = first.kind === "audio" ? Music : first.kind === "document" ? FileText : StickyNote;
  return (
    <div className="flex h-full w-full items-center justify-center">
      <Icon className="h-7 w-7 text-muted" aria-hidden="true" />
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${active ? "border-accent bg-accent/10 text-accent" : "border-border bg-surface text-muted hover:text-text"}`}
    >
      {children}
    </button>
  );
}

// Everything about one item, opened from its card: the full picture or the
// player, the details, and what can be done with it.
function Details({ item, storage, editable, isOwner, footageModes, footageContextMax, onClose }: { item: LibraryItem; storage: string; onClose: () => void } & Omit<Props, "items" | "storages">) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  const file = item.files[0];
  const isSet = item.files.length > 1;
  const size = item.files.reduce((sum, f) => sum + (f.size ?? 0), 0);
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
      className="m-auto w-[min(56rem,calc(100vw-2rem))] max-h-[calc(100vh-2rem)] rounded-xl border border-border bg-surface p-0 text-text shadow-xl backdrop:bg-black/50"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold" title={item.title}>{item.title}</h2>
          <p className="hint text-xs">
            {CATEGORY_LABEL[item.category]} · {storage}
            {size ? ` · ${formatSize(size)}` : ""}
            {isSet ? ` · ${item.files.length} slides` : ""} · added {new Date(item.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
          </p>
        </div>
        <button type="button" onClick={() => dialog.current?.close()} className="btn-secondary min-h-8 px-2" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-4 overflow-y-auto p-4 md:grid-cols-[1fr_18rem]" style={{ maxHeight: "calc(100vh - 7rem)" }}>
        <div className="min-w-0">
          {isSet ? (
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {item.files.map((slide, index) => (
                <li key={slide.id}>
                  <a href={src(slide)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src(slide)} alt={`Slide ${index + 1}`} loading="lazy" className="w-full" />
                  </a>
                  <p className="hint mt-1 text-center text-xs">Slide {index + 1}</p>
                </li>
              ))}
            </ol>
          ) : file.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src(file)} alt={file.title} className="mx-auto max-h-[60vh] rounded-lg object-contain" />
          ) : file.kind === "video" ? (
            <video src={src(file)} controls playsInline preload="metadata" className="mx-auto max-h-[60vh] w-full rounded-lg bg-black" />
          ) : file.kind === "audio" ? (
            <audio src={src(file)} controls className="w-full" />
          ) : file.kind === "text" ? (
            <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm">{file.body}</p>
          ) : (
            <a href={src(file)} target="_blank" rel="noopener noreferrer" className="btn-secondary">
              <FileText className="h-4 w-4" /> Open the document
            </a>
          )}
        </div>
        <div className="space-y-3 text-sm">
          {item.postId && (
            <Link href={`/content/${item.postId}`} className="btn-secondary w-full">
              Open the post
            </Link>
          )}
          {!isSet && file.description && <p>{file.description}</p>}
          {!isSet && file.tags.length > 0 && <p className="hint text-xs">{file.tags.map((t) => `#${t}`).join(" ")}</p>}
          {!isSet && editable && (file.kind === "image" || file.kind === "video") && <AutoTagButton item={{ id: file.id, kind: file.kind, title: file.title }} />}
          {!isSet && isOwner && item.category === "video" && (
            <details className="rounded-lg border border-border px-3 py-2">
              <summary className="cursor-pointer text-sm font-medium text-accent">Make a short from this video</summary>
              <form action={makeShortFromFootage} className="mt-2 space-y-2">
                <input type="hidden" name="id" value={file.id} />
                <label className="label text-xs" htmlFor={`mode-${file.id}`}>How should it be edited?</label>
                <select className="input text-xs" id={`mode-${file.id}`} name="mode" defaultValue="auto">
                  {footageModes.map((m) => (
                    <option key={m.key} value={m.key} title={m.note}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <label className="label text-xs" htmlFor={`context-${file.id}`}>What is this video, and why did you record it? (optional)</label>
                <textarea className="input text-xs" id={`context-${file.id}`} name="context" rows={3} maxLength={footageContextMax} placeholder="For example: my morning routine before work in Singapore; I want to show how I plan the day in ten minutes." />
                <label className="label text-xs" htmlFor={`language-${file.id}`}>Language of the voiceover and captions</label>
                <select className="input text-xs" id={`language-${file.id}`} name="language" defaultValue="">
                  <option value="">The brand&apos;s main language</option>
                  <option value="English">English</option>
                  <option value="Hindi">Hindi</option>
                </select>
                <button className="btn-secondary min-h-8 px-2 text-xs">Start editing</button>
              </form>
            </details>
          )}
          {!isSet && editable && (
            <details className="rounded-lg border border-border px-3 py-2">
              <summary className="cursor-pointer text-sm font-medium text-accent">Edit the description and tags</summary>
              <form action={updateAssetMeta} className="mt-2 space-y-2">
                <input type="hidden" name="id" value={file.id} />
                <textarea className="input text-xs" name="description" rows={3} maxLength={1000} defaultValue={file.description ?? ""} placeholder="What is in this? Where, when, who?" />
                <input className="input text-xs" name="tags" maxLength={400} defaultValue={file.tags.join(", ")} placeholder="tags, comma separated" />
                <button className="btn-secondary min-h-8 px-2 text-xs">Save</button>
              </form>
            </details>
          )}
          {!isSet && file.kind !== "text" && (
            <a href={src(file)} target="_blank" rel="noopener noreferrer" className="block text-sm font-medium text-accent">
              Open the file in a new tab
            </a>
          )}
          {!isSet && editable && (
            <form action={deleteAsset}>
              <input type="hidden" name="id" value={file.id} />
              <button className="text-sm font-medium text-danger">Remove from the library</button>
            </form>
          )}
        </div>
      </div>
    </dialog>
  );
}

const FILTER_KEY = "media-library-filter";

export function MediaLibrary(props: Props) {
  const { items, storages } = props;
  const [filter, setFilter] = useState<LibraryFilter>({ category: "all", storage: "all", query: "" });
  const [open, setOpen] = useState<string | null>(null);

  // The last choice of type and storage is remembered on this device, but
  // only reused while it still exists and still shows something: a type
  // renamed since, or a storage removed, would otherwise show an empty page.
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(FILTER_KEY) ?? "null") as Partial<LibraryFilter> | null;
      if (!saved) return;
      const restored = restoreFilter(saved, items, storages.map((s) => s.key));
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFilter((current) => ({ ...current, ...restored }));
    } catch {
      // Nothing remembered.
    }
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem(FILTER_KEY, JSON.stringify({ category: filter.category, storage: filter.storage }));
    } catch {
      // Not remembered; nothing else depends on it.
    }
  }, [filter.category, filter.storage]);

  const shown = useMemo(() => items.filter((item) => matches(item, filter)), [items, filter]);
  const tally = useMemo(() => counts(items, filter), [items, filter]);
  const storageName = (key: string) => storages.find((s) => s.key === key)?.label ?? key;
  const opened = open ? items.find((item) => item.key === open) : undefined;
  const categories = CATEGORY_ORDER.filter((c) => items.some((item) => item.category === c));

  return (
    <div className="space-y-3">
      <div className="card space-y-3 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            className="input pl-9"
            type="search"
            value={filter.query}
            onChange={(event) => setFilter({ ...filter, query: event.target.value })}
            placeholder="Search titles, descriptions and tags"
            aria-label="Search the library"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Type">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted">Type</span>
          <Chip active={filter.category === "all"} onClick={() => setFilter({ ...filter, category: "all" })}>
            All <span className="opacity-70">{tally.categories.get("all") ?? 0}</span>
          </Chip>
          {categories.map((category) => (
            <Chip key={category} active={filter.category === category} onClick={() => setFilter({ ...filter, category })}>
              {CATEGORY_LABEL[category as LibraryCategory]} <span className="opacity-70">{tally.categories.get(category) ?? 0}</span>
            </Chip>
          ))}
        </div>
        {storages.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Stored in">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted">Stored in</span>
            <Chip active={filter.storage === "all"} onClick={() => setFilter({ ...filter, storage: "all" })}>
              Everywhere <span className="opacity-70">{tally.storages.get("all") ?? 0}</span>
            </Chip>
            {storages.map((storage) => (
              <Chip key={storage.key} active={filter.storage === storage.key} onClick={() => setFilter({ ...filter, storage: storage.key })}>
                {storage.label} <span className="opacity-70">{tally.storages.get(storage.key) ?? 0}</span>
              </Chip>
            ))}
          </div>
        )}
      </div>

      <p className="hint text-xs" aria-live="polite">
        Showing {shown.length} of {items.length}. Press an item to see it in full, with its details and what you can do with it.
      </p>

      {shown.length === 0 ? (
        <p className="hint card">Nothing matches. Choose another type or storage, or clear the search.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((item) => (
            <li key={item.key}>
              <button type="button" onClick={() => setOpen(item.key)} className="card group block w-full overflow-hidden p-0 text-left transition hover:border-accent">
                <div className="aspect-[4/3] w-full overflow-hidden bg-surface-2">
                  <Thumb item={item} />
                </div>
                <div className="px-2.5 py-2">
                  <p className="truncate text-sm font-medium group-hover:text-accent" title={item.title}>
                    {item.title}
                  </p>
                  <p className="hint mt-0.5 truncate text-[11px]">
                    {CATEGORY_LABEL[item.category]}
                    {item.files.length > 1 ? ` · ${item.files.length} slides` : item.files[0].size ? ` · ${formatSize(item.files[0].size)}` : ""}
                    {storages.length > 1 ? ` · ${storageName(item.storageKey)}` : ""}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {opened && <Details item={opened} storage={storageName(opened.storageKey)} editable={props.editable} isOwner={props.isOwner} footageModes={props.footageModes} footageContextMax={props.footageContextMax} onClose={() => setOpen(null)} />}
    </div>
  );
}
