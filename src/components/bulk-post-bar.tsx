"use client";

import { useEffect, useRef, useState } from "react";

// A bar for acting on several posts at once. It sits inside a form whose post
// rows have checkboxes named "ids": Select all, how many are ticked, and
// Reject or Delete for the ticked ones (deleting asks first). The buttons
// send the form to `action`, so the bar also works inside a form that has its
// own main button (such as "Approve selected").
// `confirm` adds a main button for the ticked posts (such as "Confirm answers
// for selected"). Each button has its own action: a button that sends the
// form to its own action loses its name and value, so they cannot say which
// operation was meant.
type FormAction = (formData: FormData) => void | Promise<void>;
export function BulkPostBar({
  reject,
  remove,
  canReject,
  canDelete = true,
  confirm,
  secondary,
}: {
  reject?: FormAction;
  remove?: FormAction;
  canReject: boolean;
  canDelete?: boolean;
  confirm?: { label: string; action: FormAction };
  // A second action for the ticked posts, shown beside the main one.
  secondary?: { label: string; action: FormAction };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const boxes = () => Array.from(ref.current?.closest("form")?.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="ids"]') ?? []);
  const recount = () => setCount(boxes().filter((b) => b.checked).length);
  // Ticking any row in the same form updates the count.
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const onChange = () => setCount(Array.from(form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="ids"]')).filter((b) => b.checked).length);
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, []);
  const selectAll = (checked: boolean) => {
    for (const box of boxes()) if (!box.disabled) box.checked = checked;
    recount();
  };

  return (
    <div ref={ref} className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" aria-label="Select all" onChange={(e) => selectAll(e.currentTarget.checked)} /> Select all
      </label>
      <span className="text-muted">{count} selected</span>
      {confirm && (
        <button className="btn min-h-9 px-3" formAction={confirm.action} disabled={count === 0}>
          {confirm.label}
        </button>
      )}
      {secondary && (
        <button className="btn-secondary min-h-9 px-3" formAction={secondary.action} disabled={count === 0}>
          {secondary.label}
        </button>
      )}
      {reject && canReject && (
        <>
          <input className="input h-9 min-w-48 flex-1 py-1" name="reason" maxLength={1000} placeholder="Why reject? (optional, teaches future posts)" />
          <button className="btn-secondary min-h-9 px-3" formAction={reject} disabled={count === 0}>
            Reject selected
          </button>
        </>
      )}
      {remove && canDelete && (
        <button
          className="btn-secondary min-h-9 px-3 text-danger"
          formAction={remove}
          disabled={count === 0}
          onClick={(e) => {
            if (!window.confirm(`Delete ${count} post${count === 1 ? "" : "s"}? This cannot be undone. Published posts are kept.`)) e.preventDefault();
          }}
        >
          Delete selected
        </button>
      )}
    </div>
  );
}
