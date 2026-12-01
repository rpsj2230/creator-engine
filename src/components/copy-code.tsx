"use client";

import { useState } from "react";

// Copies a block of code (the build-along pages).
export function CopyCode({ code, label = "Copy code" }: { code: string; label?: string }) {
  const [copied, setCopied] = useState<null | boolean>(null);
  return (
    <button
      type="button"
      className={copied ? "btn-secondary min-h-9 px-3" : "btn min-h-9 px-3"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied === null ? label : copied ? "Copied ✓" : "Select the code and copy it by hand"}
    </button>
  );
}
