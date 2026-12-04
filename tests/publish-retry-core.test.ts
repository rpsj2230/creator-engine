import { describe, expect, it } from "vitest";
import { PROCESSING_RETRY_MS, PROCESSING_RETRY_NOTE, processingRetryError, processingRetryIn } from "@/lib/social/publish-retry-core";

describe("Instagram processing failures are tried once more before they count", () => {
  it("tries a Reel or carousel again in 15 minutes after a processing error, expiry or time-out", () => {
    for (const message of ["Instagram processing ERROR", "Instagram processing ERROR (Error: Media upload has failed with error code 2207026)", "Instagram processing EXPIRED", "Instagram processing timed out; it may still finish — check Instagram before retrying."]) {
      expect(processingRetryIn("instagram", message, null)).toBe(PROCESSING_RETRY_MS);
    }
  });
  it("fails on the second try, so it is never retried endlessly", () => {
    expect(processingRetryIn("instagram", "Instagram processing ERROR", processingRetryError("Instagram processing ERROR"))).toBeNull();
  });
  it("leaves every other error alone (a refusal, a sign-in, a half-posted carousel, other channels)", () => {
    expect(processingRetryIn("instagram", "Instagram container failed: Invalid parameter", null)).toBeNull();
    expect(processingRetryIn("instagram", "The carousel is published; the video was not: Instagram processing ERROR", null)).toBeNull();
    expect(processingRetryIn("instagram", "Instagram story processing ERROR", null)).toBeNull();
    expect(processingRetryIn("facebook", "Instagram processing ERROR", null)).toBeNull();
  });
  it("tells the owner it is being tried again, and keeps Instagram's words", () => {
    expect(processingRetryError("Instagram processing ERROR")).toBe(`${PROCESSING_RETRY_NOTE} Instagram processing ERROR`);
  });
});
