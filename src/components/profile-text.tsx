"use client";

import { useState } from "react";

// One profile text: a box to edit it in, a count of characters against the
// most its platform accepts, and a button that copies it for pasting there.
export function ProfileText({ name, label, limit, rows, defaultValue, where, note, disabled }: { name: string; label: string; limit: number; rows: number; defaultValue: string; where: string; note: string; disabled?: boolean }) {
  const [value, setValue] = useState(defaultValue);
  const [copied, setCopied] = useState(false);
  // Counted as the platforms count: an emoji is one character.
  const used = [...value].length;
  const over = used > limit;

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Copying can be refused by the browser; the text can still be selected by hand.
      setCopied(false);
    }
  }

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <label className="label mb-0" htmlFor={name}>
          {label}
        </label>
        <span className="flex items-center gap-2">
          <span className={`text-xs ${over ? "font-semibold text-danger" : "text-muted"}`} aria-live="polite">
            {used} of {limit} characters
          </span>
          <button type="button" onClick={copy} className="btn-secondary min-h-7 px-2 text-xs" disabled={!value.trim()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </span>
      </div>
      <textarea className={`input text-sm ${over ? "border-danger" : ""}`} id={name} name={name} rows={rows} value={value} onChange={(event) => setValue(event.target.value)} disabled={disabled} />
      <p className="hint mt-1">
        <span className="font-medium text-text">Where it goes:</span> {where} {note}
      </p>
    </div>
  );
}
