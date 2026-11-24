"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { autoTagAsset } from "@/app/library-actions";
import { makeThumb } from "@/lib/media/thumb-client";

type Item = { id: string; kind: "image" | "video" };

async function describe(item: Item): Promise<string> {
  const thumb = await makeThumb(`/api/media/${item.id}`, item.kind);
  const result = await autoTagAsset(item.id, thumb);
  if (!result.ok) throw new Error(result.error);
  return result.by === "ai" ? "Described." : (result.note ?? "No AI model could look at it; tags were taken from the file name.");
}

// Describes one stored image or video by looking at it.
export function AutoTagButton({ item }: { item: Item }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy">("idle");
  const [note, setNote] = useState("");
  return (
    <div className="mt-2">
      <button
        type="button"
        className="btn-secondary min-h-8 px-2 text-xs"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          setNote("");
          try {
            setNote(await describe(item));
            router.refresh();
          } catch (error) {
            setNote(error instanceof Error ? error.message : "Could not describe it.");
          }
          setState("idle");
        }}
      >
        {state === "busy" ? "Looking at it…" : "Describe and tag with AI"}
      </button>
      {note && <p className="hint mt-1" aria-live="polite">{note}</p>}
    </div>
  );
}

// Describes every image and video that has no description yet, one at a time.
export function AutoTagAll({ items }: { items: Item[] }) {
  const router = useRouter();
  const [done, setDone] = useState(0);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState("");
  if (items.length === 0) return null;
  return (
    <div className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">{items.length}</span> image{items.length === 1 ? "" : "s"} or video{items.length === 1 ? "" : "s"} ha{items.length === 1 ? "s" : "ve"} no description yet.
        </p>
        <button
          type="button"
          className="btn-secondary"
          disabled={running}
          onClick={async () => {
            setRunning(true);
            setDone(0);
            let failed = 0;
            let last = "";
            for (const [index, item] of items.entries()) {
              try {
                last = await describe(item);
              } catch (error) {
                failed++;
                last = error instanceof Error ? error.message : "failed";
              }
              setDone(index + 1);
            }
            setNote(failed > 0 ? `${items.length - failed} described, ${failed} could not be: ${last}` : last === "Described." ? `All ${items.length} described and tagged.` : last);
            setRunning(false);
            router.refresh();
          }}
        >
          {running ? `Describing ${done} of ${items.length}…` : "Describe and tag them all"}
        </button>
      </div>
      <p className="hint mt-1" aria-live="polite">
        {note || "An AI model looks at each one and writes what it shows, so the right picture can be found for a post. New uploads are described automatically."}
      </p>
    </div>
  );
}
