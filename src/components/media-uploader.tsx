"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UploadCloud } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { recordAsset } from "@/app/library-actions";

type Row = { name: string; status: "uploading" | "done" | "error"; message?: string };

function extFor(file: File): string {
  const fromName = file.name.includes(".") ? file.name.split(".").pop()! : "";
  if (fromName && fromName.length <= 5) return fromName.toLowerCase();
  const fromMime = file.type.split("/")[1] ?? "bin";
  return fromMime.toLowerCase();
}

export function MediaUploader({ brandId }: { brandId: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    const supabase = createClient();
    const next: Row[] = Array.from(files).map((f) => ({ name: f.name, status: "uploading" as const }));
    setRows(next);

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      try {
        const path = `${brandId}/${crypto.randomUUID()}.${extFor(file)}`;
        const { error: upErr } = await supabase.storage.from("media").upload(path, file, {
          cacheControl: "3600",
          upsert: false,
          contentType: file.type || undefined,
        });
        if (upErr) throw new Error(upErr.message);
        const result = await recordAsset({
          title: file.name,
          storagePath: path,
          mime: file.type || "application/octet-stream",
          size: file.size,
          tags: [],
        });
        if (!result.ok) {
          // Roll back the orphaned file if the metadata row failed.
          await supabase.storage.from("media").remove([path]).catch(() => {});
          throw new Error(result.error);
        }
        setRows((r) => r.map((row, idx) => (idx === i ? { ...row, status: "done" } : row)));
      } catch (error) {
        setRows((r) => r.map((row, idx) => (idx === i ? { ...row, status: "error", message: error instanceof Error ? error.message : "Failed" } : row)));
      }
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
    router.refresh();
  }

  return (
    <div className="card">
      <h2 className="mb-1 font-semibold">Upload media</h2>
      <p className="hint mb-3">Photos, videos, audio or documents. Uploaded once here, reusable across any campaign. Up to 500 MB per file.</p>
      <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-2 px-4 py-8 text-center transition hover:border-accent">
        <UploadCloud className="h-7 w-7 text-muted" />
        <span className="text-sm font-medium">{busy ? "Uploading…" : "Choose files or drop them here"}</span>
        <span className="hint">Images, video, audio, PDF</span>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,video/*,audio/*,application/pdf"
          className="sr-only"
          disabled={busy}
          onChange={(e) => handleFiles(e.target.files)}
        />
      </label>
      {rows.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm" aria-live="polite">
          {rows.map((row, idx) => (
            <li key={idx} className="flex items-center justify-between gap-2">
              <span className="truncate">{row.name}</span>
              <span className={row.status === "error" ? "text-danger" : row.status === "done" ? "text-accent" : "text-muted"}>
                {row.status === "uploading" ? "Uploading…" : row.status === "done" ? "Added" : row.message ?? "Failed"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
