// Rejected posts the owner has reviewed and closed. A closed post is done
// with: it leaves the calendar and the lists, and stays only under Posts →
// Rejected → Closed (nothing is deleted). The mark is a row in audit_logs, the
// newest row of each post winning, so no database change is needed. Every
// rejection writes an open mark, so a post rejected again after it was
// brought back comes up for review afresh. Pure, so it can be tested.

export const CLOSED_ACTION = "content.closed";

export type CloseMark = { closed: boolean; at: string };
export type MarkRow = { entity_id: string; details: unknown; created_at: string };

// Rows newest first: each post's latest mark.
export function latestMarks(rows: MarkRow[]): Map<string, CloseMark> {
  const out = new Map<string, CloseMark>();
  for (const r of rows) {
    if (out.has(r.entity_id)) continue;
    const closed = (r.details as { closed?: unknown } | null)?.closed === true;
    out.set(r.entity_id, { closed, at: r.created_at });
  }
  return out;
}

// Only a post that is still rejected counts as closed: one brought back is open.
export const isClosedPost = (status: string, mark: CloseMark | undefined): boolean => status === "rejected" && mark?.closed === true;

// Rejected posts split into the two tabs of the review page.
export function splitRejected<T extends { id: string; status: string }>(posts: T[], marks: Map<string, CloseMark>): { toReview: T[]; closed: T[] } {
  const toReview: T[] = [];
  const closed: T[] = [];
  for (const p of posts) {
    if (p.status !== "rejected") continue;
    if (isClosedPost(p.status, marks.get(p.id))) closed.push(p);
    else toReview.push(p);
  }
  return { toReview, closed };
}

// When a rejected post was rejected (its open mark), or closed; older posts
// rejected before marks were kept fall back to their last change.
export function markedAt(mark: CloseMark | undefined, fallback: string | null | undefined): string | null {
  return mark?.at ?? fallback ?? null;
}
