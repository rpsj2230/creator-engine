"use client";

import { useState } from "react";

// A value to paste into another service, with a button that copies it.
export function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className="break-all rounded bg-surface-2 px-1.5 py-0.5 text-xs">{value}</code>
      <button
        type="button"
        className="text-xs font-medium text-accent"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          } catch {
            // Copying is not allowed here; the value can still be selected by hand.
          }
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
