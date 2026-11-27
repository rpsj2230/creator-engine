"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { autoTagAsset, type AutoTagHint } from "@/app/library-actions";
import { makeThumb } from "@/lib/media/thumb-client";

type Item = { id: string; kind: "image" | "video"; title?: string };
type Outcome = { by: "ai" | "filename"; note: string; hint: AutoTagHint };

// Describes one file, and returns what was learnt about the AI models (which
// one worked, which cannot) so the next file does not repeat the search.
async function describe(item: Item, hint: AutoTagHint): Promise<Outcome> {
  const thumb = await makeThumb(`/api/media/${item.id}`, item.kind);
  const result = await autoTagAsset(item.id, thumb, hint);
  if (!result.ok) throw new Error(result.error);
  const skip = [...new Set([...(hint.skip ?? []), ...(result.failed ?? [])])];
  return {
    by: result.by,
    note: result.by === "ai" ? `Described by ${result.model ?? "AI"}.` : (result.note ?? "No AI model could look at it; tags were taken from the file name."),
    hint: { prefer: result.model ?? hint.prefer ?? null, skip },
  };
}

// Describes one stored image or video by looking at it.
export function AutoTagButton({ item }: { item: Item }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="mt-2">
      <button
        type="button"
        className="btn-secondary min-h-8 px-2 text-xs"
        disabled={busy}
        aria-busy={busy}
        onClick={async () => {
          setBusy(true);
          setNote("Looking at it… this can take up to a minute.");
          try {
            setNote((await describe(item, {})).note);
            router.refresh();
          } catch (error) {
            setNote(error instanceof Error ? error.message : "Could not describe it.");
          }
          setBusy(false);
        }}
      >
        {busy ? "Working…" : "Describe and tag with AI"}
      </button>
      {note && <p className="hint mt-1" aria-live="polite">{note}</p>}
    </div>
  );
}

// Describes every image and video that has no description yet, one at a time.
// Each one is saved as soon as it is done, so nothing is lost if the page is
// closed part way: the rest are simply still waiting next time.
export function AutoTagAll({ items }: { items: Item[] }) {
  const router = useRouter();
  const [done, setDone] = useState(0);
  const [running, setRunning] = useState(false);
  const [summary, setSummary] = useState("");
  const [lastNote, setLastNote] = useState("");
  if (items.length === 0) return null;

  const run = async () => {
    setRunning(true);
    setDone(0);
    setSummary("");
    let hint: AutoTagHint = {};
    let byAi = 0;
    let byName = 0;
    let failed = 0;
    let reason = "";
    for (const [index, item] of items.entries()) {
      setLastNote(`Looking at ${item.title ?? `file ${index + 1}`}…`);
      try {
        const outcome = await describe(item, hint);
        hint = outcome.hint;
        if (outcome.by === "ai") byAi++;
        else {
          byName++;
          reason = outcome.note;
        }
        setLastNote(outcome.note);
      } catch (error) {
        failed++;
        reason = error instanceof Error ? error.message : "failed";
      }
      setDone(index + 1);
      // Show each result as it lands, not only at the end.
      router.refresh();
    }
    setSummary(
      [
        byAi > 0 ? `${byAi} described by AI` : "",
        byName > 0 ? `${byName} tagged from the file name only` : "",
        failed > 0 ? `${failed} could not be opened` : "",
      ]
        .filter(Boolean)
        .join(", ") + (reason && (byName > 0 || failed > 0) ? `. ${reason}` : "."),
    );
    setLastNote("");
    setRunning(false);
  };

  const percent = Math.round((done / items.length) * 100);
  return (
    <div className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">{items.length}</span> image{items.length === 1 ? "" : "s"} or video{items.length === 1 ? "" : "s"} ha{items.length === 1 ? "s" : "ve"} no description yet.
        </p>
        <button type="button" className="btn-secondary" disabled={running} aria-busy={running} onClick={run}>
          {running ? `Working… ${done} of ${items.length}` : "Describe and tag them all"}
        </button>
      </div>
      {running && (
        <div className="mt-2">
          <div className="h-1.5 overflow-hidden rounded bg-surface-2" aria-hidden="true">
            <div className="h-full bg-accent transition-all" style={{ width: `${Math.max(4, percent)}%` }} />
          </div>
          <p className="hint mt-1" aria-live="polite">
            {lastNote || "Starting…"} Keep this page open until it finishes; each file is saved as soon as it is done.
          </p>
        </div>
      )}
      {!running && (
        <p className="hint mt-1" aria-live="polite">
          {summary ||
            "An AI model looks at each one and writes what it shows, so the right picture can be found for a post. If one model fails, the next is tried. New uploads are described automatically."}
        </p>
      )}
    </div>
  );
}
