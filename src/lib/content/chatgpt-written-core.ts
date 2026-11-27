// When ChatGPT's prompts got the newer rules (the hook contest, the cover
// words and a script built to be watched to the end). Posts written before
// can be rewritten with them under Posts → Written with ChatGPT.
export const NEW_CHATGPT_RULES_SINCE = "2026-11-27T15:15:00.000Z";

// The note each post gets when it is sent to ChatGPT again for the newer
// rules. The prompt shows the post's current script with it.
export const REDO_NOTE =
  "Rewrite this post with the rules above. Write a new hook that wins the hook contest (keep the old one only if it passes all six tests), give the cover words, and rebuild the script so it pays off within the first 10 seconds and holds the viewer to the end. Keep the topic, the facts and the sources; add no new claims.";

// The owner's own note (if any) comes first; the rewrite request is added once.
export function redoNote(existing: string | null | undefined): string {
  const own = (existing ?? "").trim();
  if (!own) return REDO_NOTE;
  if (own.includes(REDO_NOTE)) return own.slice(0, 2000);
  return `${own} ${REDO_NOTE}`.slice(0, 2000);
}

export type StatusGroup = "awaiting" | "approved" | "scheduled" | "published" | "other";

// Which posts can be sent to ChatGPT again: not published, not out on a
// channel, not being reviewed or published right now, not rejected (those
// are fixed under Rejected posts).
export function redoBlocked(p: { status: string; published: boolean; publishing?: boolean }): string | null {
  if (p.published || p.status === "published") return "already published";
  if (p.publishing) return "being published right now";
  if (p.status === "in_review") return "being reviewed right now";
  if (p.status === "rejected") return "rejected: fix it under Rejected posts";
  return null;
}
