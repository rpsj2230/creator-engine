// How often a page that waits for background work re-reads itself: quickly
// at first (most work finishes within a minute or two), then less often, and
// not at all after about 15 minutes (the page offers "Check again"). Each
// re-read draws the page on the server, which counts against Vercel's small
// free computing allowance. Pure: tested directly.

export const REFRESH_STOP_AFTER_SECONDS = 15 * 60;
export const REFRESH_SLOWEST_SECONDS = 60;

// The waits, in seconds, between re-reads.
export function refreshDelays(first = 8): number[] {
  const out: number[] = [];
  let total = 0;
  let wait = Math.max(3, first);
  while (total + wait <= REFRESH_STOP_AFTER_SECONDS) {
    out.push(Math.round(wait));
    total += wait;
    // A few quick checks, then each wait a little longer, up to a minute.
    if (out.length >= 6) wait = Math.min(REFRESH_SLOWEST_SECONDS, wait * 1.5);
  }
  return out;
}
