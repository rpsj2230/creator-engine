"use client";

import { useState, useTransition } from "react";
import { claimBatchPart } from "@/app/batch-actions";
import { showActionToast } from "./action-toast";

// Copies one part of a writing batch (the guide and its posts) to paste into
// a chat app, and keeps its posts for the owner.
export function CopyPart({ guide, body, ids, label }: { guide: string; body: string; ids: string[]; label: string }) {
  const [pending, startTransition] = useTransition();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={copied ? "btn-secondary min-h-9 px-3" : "btn min-h-9 px-3"}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          try {
            await navigator.clipboard.writeText(`${guide}\n\n${body}`);
          } catch {
            showActionToast(false, "The browser did not allow copying. Open the prompt below and copy its text by hand.");
            return;
          }
          setCopied(true);
          try {
            const result = await claimBatchPart(ids);
            showActionToast(result.ok, result.message);
          } catch {
            showActionToast(true, "Copied. Paste it into a new chat in ChatGPT, then paste its whole reply below.");
          }
        })
      }
    >
      {pending ? "Copying…" : copied ? `${label} copied ✓` : `Copy ${label.toLowerCase()}`}
    </button>
  );
}
