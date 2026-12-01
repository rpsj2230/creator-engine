"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { approveMany, bringBackRejected, closeRejected, deleteMany, rejectMany, reviewRejectedAgain, rewriteMany, scheduleMany, writeGeneralMany, type RowResult } from "@/app/row-actions";
import { showActionToast } from "./action-toast";
import { bulkPlan, type BulkRow } from "@/lib/content/bulk-core";

// A bar for acting on several ticked posts at once, working in place: the
// page does not reload or jump, a message confirms what happened, and the
// list updates (done posts leave it). It sits inside the list's <form>, whose
// rows have checkboxes named "ids". A checkbox may carry the post's stage
// (data-stage): the bar then offers only the actions that fit the list
// (Schedule selected for posts ready to schedule, Approve selected for
// scripts awaiting approval), leads with the one that fits the ticked posts,
// and sends each action only the posts it fits (bulk-core.ts).

export type BulkKind = "schedule" | "approve" | "approve_as_is" | "rewrite" | "reject" | "delete" | "general" | "close" | "review_again" | "bring_back" | "fix_chat";

const LABEL: Record<BulkKind, string> = {
  schedule: "Schedule selected",
  approve: "Approve selected",
  approve_as_is: "Approve selected as they are",
  rewrite: "Let AI fix selected",
  reject: "Reject selected",
  delete: "Delete selected",
  general: "Write selected without my details",
  close: "Close selected",
  review_again: "Review selected again",
  bring_back: "Bring selected back",
  fix_chat: "Fix selected with ChatGPT",
};

export function InPlaceBulkBar({ actions, primary }: { actions: BulkKind[]; primary?: BulkKind }) {
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<BulkKind | null>(null);
  // "Select all" follows the rows: ticked only while every row is ticked.
  const [all, setAll] = useState(false);
  // The answer to the last action stays under the bar until the next one.
  const [last, setLast] = useState<RowResult | null>(null);
  const boxes = () => Array.from(ref.current?.closest("form")?.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="ids"]') ?? []);
  const recount = () => {
    const list = boxes().filter((b) => !b.disabled);
    const ticked = list.filter((b) => b.checked).length;
    setCount(ticked);
    setAll(list.length > 0 && ticked === list.length);
    setRows(list.map((b) => ({ id: b.value, stage: b.dataset.stage || null, ticked: b.checked })));
  };
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const onChange = (e: Event) => {
      if ((e.target as HTMLInputElement | null)?.name === "ids") recount();
    };
    form.addEventListener("change", onChange);
    // Rows change after an action (a scheduled post is no longer ready).
    const watch = new MutationObserver(() => recount());
    watch.observe(form, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-stage", "disabled"] });
    recount();
    return () => {
      form.removeEventListener("change", onChange);
      watch.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const selectAll = (checked: boolean) => {
    for (const box of boxes()) if (!box.disabled) box.checked = checked;
    recount();
  };

  const plan = bulkPlan(actions, rows, primary);
  const run = (kind: BulkKind) => {
    const chosen = boxes().filter((b) => b.checked).map((b) => b.value);
    // Only the ticked posts this action fits (the others stay as they are).
    const fits = new Set(plan.ids[kind] ?? chosen);
    const ticked = chosen.filter((id) => fits.has(id));
    const left = chosen.length - ticked.length;
    if (ticked.length === 0) return;
    // A page, not an action: the prompt for the ticked rejected posts (at most 30).
    if (kind === "fix_chat") {
      router.push(`/content/batch?fix=${ticked.slice(0, 30).join(",")}`);
      return;
    }
    if (kind === "delete" && !window.confirm(`Delete ${ticked.length} post${ticked.length === 1 ? "" : "s"}? This cannot be undone. Published posts are kept.`)) return;
    setBusy(kind);
    setLast(null);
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
                    : kind === "close"
                      ? await closeRejected(ticked)
                      : kind === "review_again"
                        ? await reviewRejectedAgain(ticked)
                        : kind === "bring_back"
                          ? await bringBackRejected(ticked)
                          : await deleteMany(ticked);
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      if (left > 0) result = { ...result, message: `${result.message} ${left} ticked post${left === 1 ? " was" : "s were"} left as ${left === 1 ? "it was" : "they were"}: ${kind === "schedule" ? "only posts ready to schedule can be scheduled" : "only scripts awaiting approval can be approved"}.` };
      showActionToast(result.ok, result.message);
      setLast(result);
      setBusy(null);
      if (result.ok) {
        for (const box of boxes()) box.checked = false;
        recount();
        setReason("");
        // Fresh data without leaving or scrolling the page.
        router.refresh();
      }
    });
  };

  const button = (kind: BulkKind) => {
    const fit = plan.ids[kind]?.length ?? count;
    return (
      <button
        key={kind}
        type="button"
        className={kind === plan.primary ? "btn min-h-9 px-3" : kind === "delete" ? "btn-secondary min-h-9 px-3 text-danger" : "btn-secondary min-h-9 px-3"}
        disabled={fit === 0 || pending}
        title={count > 0 && fit < count ? `${fit} of the ${count} ticked posts can take this` : undefined}
        onClick={() => run(kind)}
      >
        {busy === kind && pending ? "Working…" : count > 0 && fit < count ? `${LABEL[kind]} (${fit})` : LABEL[kind]}
      </button>
    );
  };

  return (
    <div ref={ref} className="mb-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" aria-label="Select all" checked={all} onChange={(e) => selectAll(e.currentTarget.checked)} /> Select all
      </label>
      <span className="text-muted">{count} selected</span>
      {plan.shown.filter((a) => a !== "reject" && a !== "delete").map(button)}
      {plan.shown.includes("reject") && (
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
      {plan.shown.includes("delete") && button("delete")}
    </div>
      {pending && busy && <p className="mt-2 text-muted">Working on {plan.ids[busy]?.length ?? count} post{(plan.ids[busy]?.length ?? count) === 1 ? "" : "s"}… this can take a few seconds.</p>}
      {last && !pending && (
        <p className={`mt-2 flex items-start gap-2 ${last.ok ? "text-ok" : "text-danger"}`} role="status">
          <span className="min-w-0 flex-1">{last.message}</span>
          <button type="button" className="text-xs text-muted hover:underline" onClick={() => setLast(null)}>Hide</button>
        </p>
      )}
    </div>
  );
}
