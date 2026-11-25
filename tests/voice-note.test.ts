import { describe, expect, it } from "vitest";
import { isNetworkFailure, voiceTries, WORKER_VOICE_NOTE } from "@/lib/media/voice-note";

describe("voiceovers that fail on the network", () => {
  it("are told apart from real voice failures", () => {
    expect(isNetworkFailure("fetch failed")).toBe(true);
    expect(isNetworkFailure("fetch failed (UND_ERR_SOCKET other side closed) after 3 tries")).toBe(true);
    expect(isNetworkFailure("upload failed: HTTP 503 Service Unavailable")).toBe(true);
    expect(isNetworkFailure("mp3 encode failed: invalid data")).toBe(false);
    expect(isNetworkFailure("upload failed: HTTP 403 Forbidden")).toBe(false);
  });
  it("count their tries in the note", () => {
    expect(voiceTries(WORKER_VOICE_NOTE)).toBe(0);
    expect(voiceTries(`${WORKER_VOICE_NOTE} [try 2]`)).toBe(2);
    expect(voiceTries(null)).toBe(0);
  });
});

describe("a voiceover being recorded", () => {
  it("keeps its try count while claimed", async () => {
    const { claimedNote, isClaimedNote } = await import("@/lib/media/voice-note");
    expect(claimedNote(0)).toBeNull();
    expect(claimedNote(2)).toBe("[try 2]");
    expect(voiceTries(claimedNote(2))).toBe(2);
    expect(isClaimedNote(null)).toBe(true);
    expect(isClaimedNote("[try 2]")).toBe(true);
    // Handed back to the queue after the claim (the words changed): not the claimed recording.
    expect(isClaimedNote(WORKER_VOICE_NOTE)).toBe(false);
    expect(isClaimedNote(`${WORKER_VOICE_NOTE} [try 1]`)).toBe(false);
  });
  it("shows the owner a note, not an error", async () => {
    const { isWorkerNote, workerNoteText } = await import("@/lib/media/voice-note");
    expect(isWorkerNote(`${WORKER_VOICE_NOTE} [try 2]`)).toBe(true);
    expect(isWorkerNote("[try 1]")).toBe(true);
    expect(isWorkerNote("Render failed: ffmpeg exited")).toBe(false);
    expect(workerNoteText(`${WORKER_VOICE_NOTE} [try 2]`)).toContain("try 2 of 3");
    expect(workerNoteText(WORKER_VOICE_NOTE)).toBe(WORKER_VOICE_NOTE);
  });
});
