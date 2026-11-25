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
