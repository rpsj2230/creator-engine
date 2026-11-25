import Link from "next/link";
import { approveOne, rejectOne, rewriteOne, scheduleOne } from "@/app/content-actions";

// One post's own buttons in a list. They must sit inside the list's <form>
// (with its "back" field): each button is bound to its post, so ticking is
// not needed for a single post.
export function PostRowActions({ id, approve, approveLabel = "Approve", rewrite, rewriteLabel = "Rewrite", reject, schedule, openLabel = "Open" }: { id: string; approve?: boolean; approveLabel?: string; rewrite?: boolean; rewriteLabel?: string; reject?: boolean; schedule?: boolean; openLabel?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {schedule && (
        <button className="btn min-h-9 px-3" formAction={scheduleOne.bind(null, id)}>
          Schedule
        </button>
      )}
      {approve && (
        <button className="btn min-h-9 px-3" formAction={approveOne.bind(null, id)}>
          {approveLabel}
        </button>
      )}
      {rewrite && (
        <button className="btn-secondary min-h-9 px-3" formAction={rewriteOne.bind(null, id)} title="Rewrites it with your note below (open Preview), or with the reviewers' points">
          {rewriteLabel}
        </button>
      )}
      {reject && (
        <button className="btn-secondary min-h-9 px-3 text-danger" formAction={rejectOne.bind(null, id)} title="Rejects it, with your reason below (open Preview) if you give one">
          Reject
        </button>
      )}
      <Link href={`/content/${id}`} className="btn-secondary min-h-9 px-3">
        {openLabel}
      </Link>
    </div>
  );
}

// Inside a post's preview: what Rewrite and Reject use for this post only.
// Text areas, so pressing Enter never submits the list's form by mistake.
export function PostNoteFields({ id, rewrite, reject }: { id: string; rewrite?: boolean; reject?: boolean }) {
  if (!rewrite && !reject) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {rewrite && (
        <div>
          <label className="label" htmlFor={`note_${id}`}>What should change? (used by Rewrite)</label>
          <textarea className="input" id={`note_${id}`} name={`note_${id}`} rows={2} maxLength={2000} placeholder="e.g. Shorter hook; add one real example; say AI agent, not chatbot" />
        </div>
      )}
      {reject && (
        <div>
          <label className="label" htmlFor={`reason_${id}`}>Why reject? (optional, teaches future posts)</label>
          <textarea className="input" id={`reason_${id}`} name={`reason_${id}`} rows={2} maxLength={1000} placeholder="e.g. Too generic; not my audience" />
        </div>
      )}
    </div>
  );
}
