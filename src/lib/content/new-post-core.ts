// "New post": one post made on its own, outside any campaign (a campaign is
// optional). The rules here are pure, so they can be tested.

// content_assets roles: the owner's photos/clips for the video ("own"), kept
// whatever the writer picks; reference pictures for the writer ("reference"),
// never shown in the video.
export const OWN_ROLE = "own";
export const REFERENCE_ROLE = "reference";
// The owner's chosen posting time for a post (HH:MM in the brand's time zone).
export const OWNER_TIME_ACTION = "content.time_set_by_owner";

export type Writer = "ai" | "chat" | "self";
export type When = "next" | "today" | "date" | "none";
export const FORMATS = ["short_video", "long_video", "carousel"] as const;

// Web and video links in the owner's text (at most ten), cleaned.
export function parseLinks(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  const out: string[] = [];
  for (const raw of found) {
    const url = raw.replace(/[.,;:!?]+$/, "");
    try {
      const u = new URL(url);
      if ((u.protocol === "https:" || u.protocol === "http:") && !out.includes(u.toString())) out.push(u.toString());
    } catch {
      // Not a link.
    }
    if (out.length >= 10) break;
  }
  return out;
}

// What the writer is told about this post besides its title: the owner's
// notes, the links to look at, and what the reference pictures show. Kept as
// the post's angle, so the app's AI and the ChatGPT prompt both receive it.
export function referenceBrief(input: { notes: string; links: string[]; pictures: { title: string; description: string | null }[] }): string {
  const parts: string[] = [];
  const notes = input.notes.replace(/\r/g, "").trim();
  if (notes) parts.push(notes);
  if (input.links.length > 0) {
    parts.push(`Reference links from the owner (take the ideas and facts, do not copy the wording):\n${input.links.map((l) => `- ${l}`).join("\n")}`);
  }
  const pictures = input.pictures.filter((p) => p.title || p.description);
  if (pictures.length > 0) {
    parts.push(`Reference pictures from the owner (what they show, to guide the post):\n${pictures.map((p) => `- ${(p.description || p.title).replace(/\s+/g, " ").trim().slice(0, 300)}`).join("\n")}`);
  }
  return parts.join("\n\n").slice(0, 4000);
}

export function parseTime(value: string): string | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

// A full day the owner chose for this post: which planned post makes room,
// moving to the next free day. Never a published or scheduled post, nor one
// whose date the owner set; the newest planned one goes first.
export type DayPost = { id: string; status: string; createdAt: string; scheduled: boolean; ownerDated: boolean };
export function postToMove(posts: DayPost[]): string | null {
  const movable = posts.filter((p) => p.status !== "published" && !p.scheduled && !p.ownerDated).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return movable[0]?.id ?? null;
}

// Whether a post the owner wrote can skip the script approval: the rules
// found nothing blocking and it scores as well as an approval needs.
export const SELF_APPROVE_SCORE = 85;
export function selfApproves(score: number, blocking: boolean): boolean {
  return !blocking && score >= SELF_APPROVE_SCORE;
}
