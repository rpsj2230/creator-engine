"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UploadCloud } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { autoTagAsset, discardUploadAction, prepareUploadAction, recordAsset } from "@/app/library-actions";
import { makeThumb } from "@/lib/media/thumb-client";
import { uploadToBox } from "@/lib/storage/box-upload";

type Row = { name: string; status: "uploading" | "done" | "error"; message?: string };

export type UploadedAsset = { id: string; title: string; kind: "image" | "video" | "other"; description: string | null };

// The library's uploader. With `onUploaded` (the New post form), each file is
// handed back once saved and described, and the page is not reloaded.
export function MediaUploader({ onUploaded, title = "Upload media", hint = "Photos, videos, audio or documents. Uploaded once here and reusable across any campaign.", accept = "image/*,video/*,audio/*,application/pdf", tags = [] }: { onUploaded?: (asset: UploadedAsset) => void; title?: string; hint?: string; accept?: string; tags?: string[] } = {}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  const setRow = (idx: number, patch: Partial<Row>) =>
    setRows((r) => r.map((row, i) => (i === idx ? { ...row, ...patch } : row)));

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setRows(Array.from(files).map((f) => ({ name: f.name, status: "uploading" as const })));
    const supabase = createClient();

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const mime = file.type || "application/octet-stream";
      let planned: { key: string; targetId: string | null; externalId: string | null } | null = null;
      try {
        const plan = await prepareUploadAction({ name: file.name, mime, size: file.size });
        if (!plan.ok) throw new Error(plan.error);
        planned = { key: plan.key, targetId: plan.targetId, externalId: null };

        if (plan.mode === "s3") {
          let res: Response;
          try {
            res = await fetch(plan.url, { method: "PUT", headers: { "Content-Type": plan.contentType }, body: file });
          } catch {
            throw new Error("Could not reach storage. Check the bucket's CORS settings.");
          }
          if (!res.ok) throw new Error(`Storage refused the upload (HTTP ${res.status}).`);
        } else if (plan.mode === "drive") {
          let res: Response;
          try {
            res = await fetch(plan.url, { method: "PUT", headers: { "Content-Type": plan.contentType }, body: file });
          } catch {
            throw new Error("Could not reach Google Drive. Try again.");
          }
          if (!res.ok) throw new Error(`Google Drive refused the upload (HTTP ${res.status}).`);
          const created = (await res.json()) as { id?: string };
          if (!created.id) throw new Error("Google Drive did not return the file.");
          planned.externalId = created.id;
        } else if (plan.mode === "box") {
          const boxId = await uploadToBox(
            { accessToken: plan.accessToken, folderId: plan.folderId, name: plan.name, size: plan.size, uploadMode: plan.uploadMode },
            file,
          );
          planned.externalId = boxId;
        } else {
          const { error } = await supabase.storage.from("media").upload(plan.key, file, {
            cacheControl: "3600",
            upsert: false,
            contentType: mime,
          });
          if (error) throw new Error(error.message);
        }

        const recorded = await recordAsset({
          title: file.name,
          storagePath: plan.key,
          storageTargetId: plan.targetId,
          externalId: planned.externalId,
          mime,
          size: file.size,
          tags,
        });
        if (!recorded.ok) throw new Error(recorded.error);
        setRow(i, { status: "done" });
        // Describe and tag it by looking at it, so it can be found for posts
        // later. The upload has already succeeded; this never undoes it.
        const kind = mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : null;
        let description: string | null = null;
        if (kind) {
          try {
            setRow(i, { status: "done", message: "Describing it…" });
            const tagged = await autoTagAsset(recorded.id, await makeThumb(file, kind));
            if (tagged.ok && "description" in tagged && typeof tagged.description === "string") description = tagged.description;
            setRow(i, {
              status: "done",
              message: !tagged.ok ? `Uploaded. Not described: ${tagged.error}` : tagged.by === "ai" ? `Described and tagged: ${tagged.tags.slice(0, 6).join(", ")}` : `Uploaded. ${tagged.note ?? "No AI model could look at it."}`,
            });
          } catch (error) {
            setRow(i, { status: "done", message: `Uploaded. Not described: ${error instanceof Error ? error.message : "the preview could not be made"}` });
          }
        }
        onUploaded?.({ id: recorded.id, title: file.name, kind: kind ?? "other", description });
      } catch (error) {
        if (planned) await discardUploadAction(planned.key, planned.targetId, planned.externalId).catch(() => {});
        setRow(i, { status: "error", message: error instanceof Error ? error.message : "Failed" });
      }
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
    if (!onUploaded) router.refresh();
  }

  return (
    <div className="card">
      <h2 className="mb-1 font-semibold">{title}</h2>
      <p className="hint mb-3">{hint}</p>
      <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-2 px-4 py-8 text-center transition hover:border-accent">
        <UploadCloud className="h-7 w-7 text-muted" />
        <span className="text-sm font-medium">{busy ? "Uploading…" : "Choose files or drop them here"}</span>
        <span className="hint">Images, video, audio, PDF</span>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={accept}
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
                {row.status === "uploading" ? "Uploading…" : row.status === "done" ? (row.message ?? "Added") : (row.message ?? "Failed")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
