// Instagram now and then fails to process a video or image it was given
// ("processing ERROR", or it never finishes) although the same file goes
// through on another try: on 4 Dec 2026 one Reel failed this way while an
// identical one (same encoder, length, storage and cover) had gone out four
// hours earlier. Such a channel is tried once more, fifteen minutes later,
// before it counts as failed. Nothing can be posted twice: Instagram only
// shows what is published by a separate step after processing finishes, and
// a container that failed processing is never published. Pure: tested
// directly.

export const PROCESSING_RETRY_MS = 15 * 60_000;
export const PROCESSING_RETRY_NOTE = "Instagram could not process it on the first try; trying again in 15 minutes.";

const PROCESSING_FAILURE = /^Instagram processing (ERROR|EXPIRED|timed out)/;

// How long to wait before the one more try, or null when the channel fails
// now (another kind of error, or this was already the second try).
export function processingRetryIn(platform: string, message: string, previousError: string | null | undefined): number | null {
  if (platform !== "instagram" || !PROCESSING_FAILURE.test(message)) return null;
  if ((previousError ?? "").startsWith(PROCESSING_RETRY_NOTE)) return null;
  return PROCESSING_RETRY_MS;
}

// What the post's page shows while the second try waits.
export const processingRetryError = (message: string): string => `${PROCESSING_RETRY_NOTE} ${message}`.slice(0, 500);
