"use client";

import Link from "@/components/app-link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { amendRow, approveRow, bringBackRejected, checkTodoRow, closeRejected, markTodoDoneRow, keepBothRow, rejectRow, remakeVideoRow, reserveRow, reviewRejectedAgain, rewriteRow, scheduleRow, skipTodoRow, addTodoRow, writeGeneralMany, type RowResult } from "@/app/row-actions";
import { showActionToast } from "./action-toast";

// One post's own buttons in a list. They work in place: the page does not
// reload or jump, a message confirms what happened, and the list updates
// (the post leaves it when it is done), so the owner carries on down the list.
// Rewrite and Reject use the post's own note boxes (inside its preview).

type Kind = "schedule" | "approve" | "rewrite" | "reject" | "general" | "amend" | "remake" | "reserve" | "close" | "review_again" | "bring_back";

const valueOf = (id: string) => (document.getElementById(id) as HTMLTextAreaElement | null)?.value ?? "";

export function PostRowActions({
  id,
  from = "",
  approve,
  approveLabel = "Approve",
  rewrite,
  rewriteLabel = "Rewrite",
  reject,
  schedule,
  general,
  amend,
  reserve,
  scheduleLabel = "Schedule",
  rejectNote = "",
  openLabel = "Open",
  close,
  reviewAgain,
  bringBack,
  noOpen,
}: {
  id: string;
  from?: string;
  approve?: boolean;
  approveLabel?: string;
  rewrite?: boolean;
  rewriteLabel?: string;
  reject?: boolean;
  schedule?: boolean;
  // "Write without my details" (a post waiting for the owner's facts).
  general?: boolean;
  // Step 2 (Ready to schedule): "Change words" and "Remake video", with the
  // note written in the post's preview.
  amend?: boolean;
  // "Keep in reserve": no date, not scheduled; waits on the reserve shelf.
  reserve?: boolean;
  scheduleLabel?: string;
  // The reason saved by Reject when no reason box is filled in.
  rejectNote?: string;
  openLabel?: string;
  // Posts → Rejected: Close (off the calendar and lists), Review again (a
  // closed one back under To review), Bring back (to approval).
  close?: boolean;
  reviewAgain?: boolean;
  bringBack?: boolean;
  // On the post's own page: no Open button.
  noOpen?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const run = (kind: Kind) => {
    setBusy(kind);
    startTransition(async () => {
      let result: RowResult;
      try {
        result =
          kind === "schedule"
            ? await scheduleRow(id)
            : kind === "approve"
              ? await approveRow(id)
              : kind === "reject"
                ? await rejectRow(id, valueOf(`reason_${id}`) || rejectNote)
                : kind === "general"
                  ? await writeGeneralMany([id])
                  : kind === "amend"
                    ? await amendRow(id, valueOf(`amend_${id}`))
                    : kind === "remake"
                      ? await remakeVideoRow(id, valueOf(`amend_${id}`))
                      : kind === "reserve"
                        ? await reserveRow(id)
                        : kind === "close"
                          ? await closeRejected([id])
                          : kind === "review_again"
                            ? await reviewRejectedAgain([id])
                            : kind === "bring_back"
                              ? await bringBackRejected([id])
                              : await rewriteRow(id, valueOf(`note_${id}`));
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      showActionToast(result.ok, result.message);
      setBusy(null);
      if (result.ok && result.href) {
        // Written with ChatGPT: its prompt (with the note) opens, as no AI rewrites it.
        setDone("Get it from ChatGPT →");
        router.push(result.href);
      } else if (result.ok) {
        setDone({ schedule: "Scheduled ✓", approve: "Approved ✓", reject: "Rejected", rewrite: "Being rewritten ✓", general: "Being rewritten as a general post ✓", amend: "Being changed ✓", remake: "New video being made ✓", reserve: "In reserve ✓", close: "Closed ✓", review_again: "Back under To review ✓", bring_back: "Brought back ✓" }[kind]);
        // Fresh data without leaving or scrolling the page.
        router.refresh();
      }
    });
  };

  if (done) return <span className="badge border-ok text-ok">{done}</span>;
  const label = (kind: Kind, text: string) => (busy === kind && pending ? "Working…" : text);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {schedule && (
        <button type="button" className="btn min-h-9 px-3" disabled={pending} onClick={() => run("schedule")}>
          {label("schedule", scheduleLabel)}
        </button>
      )}
      {reserve && (
        <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("reserve")} title="No date and not scheduled: it waits on the reserve shelf and fills an empty posting time by itself">
          {label("reserve", "Keep in reserve")}
        </button>
      )}
      {approve && (
        <button type="button" className="btn min-h-9 px-3" disabled={pending} onClick={() => run("approve")}>
          {label("approve", approveLabel)}
        </button>
      )}
      {rewrite && (
        <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("rewrite")} title="Rewrites it with your note (in Preview), or with the reviewers' points">
          {label("rewrite", rewriteLabel)}
        </button>
      )}
      {amend && (
        <>
          <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("amend")} title="Rewrites the words with your note (in Watch the video and read the script); the new video comes back here, no second script approval">
            {label("amend", "Change words")}
          </button>
          <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("remake")} title="Same words and voice, new visuals following your note (optional)">
            {label("remake", "Remake video")}
          </button>
        </>
      )}
      {general && (
        <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("general")} title="Closes its questions and rewrites it as an honest general post">
          {label("general", "Write without my details")}
        </button>
      )}
      {reject && (
        <button type="button" className="btn-secondary min-h-9 px-3 text-danger" disabled={pending} onClick={() => run("reject")} title="Rejects it, with your reason (in Preview) if you give one">
          {label("reject", "Reject")}
        </button>
      )}
      {close && (
        <button type="button" className="btn min-h-9 px-3" disabled={pending} onClick={() => run("close")} title="Done with it: it leaves the calendar and lists, and is kept under Rejected → Closed. Nothing is deleted.">
          {label("close", "Close")}
        </button>
      )}
      {reviewAgain && (
        <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("review_again")} title="Back under To review, and on the calendar and lists again">
          {label("review_again", "Review again")}
        </button>
      )}
      {bringBack && (
        <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={() => run("bring_back")} title="Not rejected any more: back to Awaiting approval (or written first, when it has no script)">
          {label("bring_back", "Bring back")}
        </button>
      )}
      {!noOpen && (
        <Link href={`/content/${id}${from ? `?from=${from}` : ""}`} className="btn-secondary min-h-9 px-3">
          {openLabel}
        </Link>
      )}
    </div>
  );
}

// Inside a post's preview: what Rewrite and Reject use for this post only.
export function PostNoteFields({ id, rewrite, reject, amend }: { id: string; rewrite?: boolean; reject?: boolean; amend?: boolean }) {
  if (!rewrite && !reject && !amend) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {amend && (
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`amend_${id}`}>What should change? (used by Change words or Remake video)</label>
          <textarea className="input" id={`amend_${id}`} rows={2} maxLength={2000} placeholder="Words: e.g. Shorter hook; say CPF, not provident fund. Video: e.g. More real footage, fewer boards; no office scenes." />
          <p className="hint mt-1">Change words: the script is rewritten with your note and the video remade. Remake video: same words and voice, new visuals. Either way it comes back to Ready to schedule.</p>
        </div>
      )}
      {rewrite && (
        <div>
          <label className="label" htmlFor={`note_${id}`}>What should change? (used by Rewrite)</label>
          <textarea className="input" id={`note_${id}`} rows={2} maxLength={2000} placeholder="e.g. Shorter hook; add one real example; say AI agent, not chatbot" />
        </div>
      )}
      {reject && (
        <div>
          <label className="label" htmlFor={`reason_${id}`}>Why reject? (optional, teaches future posts)</label>
          <textarea className="input" id={`reason_${id}`} rows={2} maxLength={1000} placeholder="e.g. Too generic; not my audience" />
        </div>
      )}
    </div>
  );
}

// Possible repeats: keep both posts (they are not the same post), in place.
export function KeepBothButton({ a, b }: { a: string; b: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);
  if (done) return <span className="badge border-ok text-ok">Both kept ✓</span>;
  return (
    <button
      type="button"
      className="btn-secondary min-h-9 px-3"
      disabled={pending}
      title="They are different posts: keep both and stop showing this pair"
      onClick={() =>
        startTransition(async () => {
          let result: RowResult;
          try {
            result = await keepBothRow(a, b);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) {
            setDone(true);
            router.refresh();
          }
        })
      }
    >
      {pending ? "Working…" : "Keep both"}
    </button>
  );
}

// On a post's own page: "Keep in reserve" (no date, not scheduled), in place.
export function ReserveButton({ id, scheduled }: { id: string; scheduled?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);
  if (done) return <span className="badge border-ok text-ok">In reserve ✓</span>;
  return (
    <button
      type="button"
      className="btn-secondary"
      disabled={pending}
      title="No date and not scheduled: it waits on the reserve shelf (Needs me) and fills an empty posting time by itself"
      onClick={() => {
        if (scheduled && !window.confirm("Take this post off its date and cancel its scheduled publishing? It then waits on the reserve shelf.")) return;
        startTransition(async () => {
          let result: RowResult;
          try {
            result = await reserveRow(id);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) {
            setDone(true);
            router.refresh();
          }
        });
      }}
    >
      {pending ? "Working…" : "Keep in reserve"}
    </button>
  );
}

// "Skip" (or "Show again") on one of the owner's to-dos, in place.
export function SkipTodoButton({ id, skipped = false }: { id: string; skipped?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="btn-secondary min-h-9 px-3"
      disabled={pending}
      title={skipped ? "Show it in Needs me again" : "Hide it from Needs me; it stays on the To-do page"}
      onClick={() =>
        startTransition(async () => {
          let result: RowResult;
          try {
            result = await skipTodoRow(id, !skipped);
          } catch {
            result = { ok: false, message: "That did not go through. Check your connection and try again." };
          }
          showActionToast(result.ok, result.message);
          if (result.ok) router.refresh();
        })
      }
    >
      {pending ? "Working…" : skipped ? "Show again" : "Skip"}
    </button>
  );
}

// The buttons of one to-do, by its state: Skip; Add to my to-do (optional
// items); Remove from my to-do (an optional item that was added); Show again.
export function TodoButtons({ id, state, optional = false, checkable = false, markedDone = false }: { id: string; state: "todo" | "done" | "optional" | "skipped"; optional?: boolean; checkable?: boolean; markedDone?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  // The answer to "Check now" stays under the buttons (it may say what to fix).
  const [last, setLast] = useState<RowResult | null>(null);
  const act = (key: string, call: () => Promise<RowResult>) => {
    setBusy(key);
    startTransition(async () => {
      let result: RowResult;
      try {
        result = await call();
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      showActionToast(result.ok, result.message);
      setBusy(null);
      setLast(result);
      if (result.ok || key === "check") router.refresh();
    });
  };
  const button = (key: string, label: string, call: () => Promise<RowResult>, primary = false, title?: string) => (
    <button key={key} type="button" className={primary ? "btn min-h-9 px-3" : "btn-secondary min-h-9 px-3"} disabled={pending} title={title} onClick={() => act(key, call)}>
      {pending && busy === key ? "Working…" : label}
    </button>
  );
  // Done by the app's own check: nothing to press. Marked done by the owner:
  // it can be shown again.
  if (state === "done" && !markedDone) return null;
  if (state === "done") return <span className="flex flex-wrap gap-2">{button("show", "Show again", () => skipTodoRow(id, false), false, "Show it in Needs me again until it is done")}</span>;
  return (
    <span className="flex flex-wrap gap-2">
      {checkable && (state === "todo" || state === "skipped") && button("check", "Check now", () => checkTodoRow(id), true, "Test it now: when it works, this ticks itself off")}
      {state === "optional" && button("add", "Add to my to-do", () => addTodoRow(id, true), true, "Show it in Needs me until it is done")}
      {state === "todo" && optional && button("remove", "Remove from my to-do", () => addTodoRow(id, false), false, "Back to optional")}
      {(state === "todo" || state === "skipped") && button("done", "Mark as done", () => markTodoDoneRow(id), !checkable, "You have done it: close it (Show again on the To-do page brings it back)")}
      {(state === "todo" || state === "optional") && button("skip", "Skip", () => skipTodoRow(id, true), false, "Hide it from Needs me; it stays here, marked Skipped")}
      {state === "skipped" && button("show", "Show again", () => skipTodoRow(id, false), false, optional ? "Back to optional" : "Show it in Needs me again until it is done")}
      {last && !last.ok && <span className="basis-full text-sm text-danger" role="status">{last.message}</span>}
    </span>
  );
}
