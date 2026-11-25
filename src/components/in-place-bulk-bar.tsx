"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { approveMany, deleteMany, rejectMany, rewriteMany, scheduleMany, writeGeneralMany, type RowResult } from "@/app/row-actions";
import { showActionToast } from "./action-toast";

// A bar for acting on several ticked posts at once, working in place: the
// page does not reload or jump, a message confirms what happened, and the
// list updates (done posts leave it). It sits inside the list's <form>, whose
// rows have checkboxes named "ids".

export type BulkKind = "schedule" | "approve" | "approve_as_is" | "rewrite" | "reject" | "delete" | "general";

const LABEL: Record<BulkKind, string> = {
  schedule: "Schedule selected",
  approve: "Approve selected",
  approve_as_is: "Approve selected as they are",
  rewrite: "Let AI fix selected",
  reject: "Reject selected",
  delete: "Delete selected",
  general: "Write selected without my details",
};

export function InPlaceBulkBar({ actions, primary }: { actions: BulkKind[]; primary?: BulkKind }) {
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<BulkKind | null>(null);
  const boxes = () => Array.from(ref.current?.closest("form")?.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="ids"]') ?? []);
  const recount = () => setCount(boxes().filter((b) => b.checked).length);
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

  const run = (kind: BulkKind) => {
    const ticked = boxes().filter((b) => b.checked).map((b) => b.value);
    if (ticked.length === 0) return;
    if (kind === "delete" && !window.confirm(`Delete ${ticked.length} post${ticked.length === 1 ? "" : "s"}? This cannot be undone. Published posts are kept.`)) return;
    setBusy(kind);
    startTransition(async () => {
      let result: RowResult;
      try {
        result =
          kind === "schedule"
            ? await scheduleMany(ticked)
            : kind === "approve" || kind === "approve_as_is"
              ? await approveMany(ticked)
              : kind === "rewrite"
                ? await rewriteMany(ticked)
                : kind === "reject"
                  ? await rejectMany(ticked, reason)
                  : kind === "general"
                    ? await writeGeneralMany(ticked)
                    : await deleteMany(ticked);
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      showActionToast(result.ok, result.message);
      setBusy(null);
      if (result.ok) {
        for (const box of boxes()) box.checked = false;
        setCount(0);
        setReason("");
        // Fresh data without leaving or scrolling the page.
        router.refresh();
      }
    });
  };

  const button = (kind: BulkKind) => (
    <button
      key={kind}
      type="button"
      className={kind === primary ? "btn min-h-9 px-3" : kind === "delete" ? "btn-secondary min-h-9 px-3 text-danger" : "btn-secondary min-h-9 px-3"}
      disabled={count === 0 || pending}
      onClick={() => run(kind)}
    >
      {busy === kind && pending ? "Working…" : LABEL[kind]}
    </button>
  );

  return (
    <div ref={ref} className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" aria-label="Select all" onChange={(e) => selectAll(e.currentTarget.checked)} /> Select all
      </label>
      <span className="text-muted">{count} selected</span>
      {actions.filter((a) => a !== "reject" && a !== "delete").map(button)}
      {actions.includes("reject") && (
        <>
          <input
            className="input h-9 min-w-48 flex-1 py-1"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              // Enter must not send the list's old form.
              if (e.key === "Enter") e.preventDefault();
            }}
            maxLength={1000}
            placeholder="Why reject? (optional, teaches future posts)"
          />
          {button("reject")}
        </>
      )}
      {actions.includes("delete") && button("delete")}
    </div>
  );
}
