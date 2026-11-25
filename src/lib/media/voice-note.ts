// Shown on a post while the worker records its voiceover. Kept in its own
// module so pages can read it without pulling in server code.
export const WORKER_VOICE_NOTE = "The worker is recording this voiceover with the built-in voice. It usually arrives within a few minutes.";

// How a failed attempt by the worker is recorded. Such a post is not retried
// by itself (it would fail the same way every run); the owner can start it
// again from the post's page.
export const WORKER_VOICE_FAILED = "The worker could not record the voiceover";

// Shown on a post while the worker edits the owner's footage into a short.
export const FOOTAGE_NOTE = "The worker is editing your footage: listening to it, choosing the parts to keep, cutting and captioning. It usually takes a few minutes.";

// Every note above is information for the owner, not an error.
export const WORKER_NOTES = [WORKER_VOICE_NOTE, FOOTAGE_NOTE];

// A failure of the network rather than of the voice: worth trying again.
export function isNetworkFailure(message: string): boolean {
  return /fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|socket|other side closed|network|timed out|aborted|HTTP 5\d\d/i.test(message);
}

// How many times the worker's voice has been tried for a post ("[try 2]").
export function voiceTries(note: string | null): number {
  const m = /\[try (\d+)\]/.exec(note ?? "");
  return m ? Number(m[1]) : 0;
}
