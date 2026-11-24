import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Hoisted so the vi.mock factories below can reference them.
const h = vi.hoisted(() => ({
  synthesize: vi.fn<(ssml: string) => Promise<ArrayBuffer>>(),
  synthesizeEdge: vi.fn<(ssml: string) => Promise<ArrayBuffer>>(),
  state: { azure: true },
}));

vi.mock("@/lib/media/azure-tts", () => ({
  azureConfigured: () => h.state.azure,
  synthesize: h.synthesize,
}));
vi.mock("@/lib/media/edge-tts", () => ({ synthesizeEdge: h.synthesizeEdge }));

import { onlineVoiceAvailable, synthesizeSpeech, voiceAvailable } from "@/lib/media/tts";
import { WORKER_VOICE_FAILED, WORKER_VOICE_NOTE } from "@/lib/media/voice-note";

const bytes = (n: number): ArrayBuffer => new Uint8Array(n).fill(1).buffer;

afterEach(() => {
  vi.clearAllMocks();
  h.state.azure = true;
  delete process.env.DISABLE_FREE_TTS;
});

describe("synthesizeSpeech fallback", () => {
  it("uses Azure when it succeeds, without touching the fallback", async () => {
    h.synthesize.mockResolvedValue(bytes(10));
    const r = await synthesizeSpeech("<speak/>");
    expect(r.engine).toBe("azure");
    expect(h.synthesizeEdge).not.toHaveBeenCalled();
  });

  it("falls back to the free engine when Azure fails (e.g. monthly cap)", async () => {
    h.synthesize.mockRejectedValue(new Error("The free voice quota is used up for now."));
    h.synthesizeEdge.mockResolvedValue(bytes(10));
    const r = await synthesizeSpeech("<speak/>");
    expect(r.engine).toBe("edge");
    expect(h.synthesize).toHaveBeenCalledOnce();
  });

  it("uses the free engine directly when Azure is not configured", async () => {
    h.state.azure = false;
    h.synthesizeEdge.mockResolvedValue(bytes(10));
    const r = await synthesizeSpeech("<speak/>");
    expect(r.engine).toBe("edge");
    expect(h.synthesize).not.toHaveBeenCalled();
  });

  it("treats empty audio as a failure and moves on", async () => {
    h.synthesize.mockResolvedValue(bytes(0));
    h.synthesizeEdge.mockResolvedValue(bytes(10));
    const r = await synthesizeSpeech("<speak/>");
    expect(r.engine).toBe("edge");
  });

  it("throws an aggregated error when every engine fails", async () => {
    h.synthesize.mockRejectedValue(new Error("azure down"));
    h.synthesizeEdge.mockRejectedValue(new Error("edge down"));
    await expect(synthesizeSpeech("<speak/>")).rejects.toThrow(/azure down.*edge down/);
  });

  it("runs Azure-only when the free fallback is disabled", async () => {
    process.env.DISABLE_FREE_TTS = "1";
    h.state.azure = false;
    await expect(synthesizeSpeech("<speak/>")).rejects.toThrow(/No voice engine/);
    expect(h.synthesizeEdge).not.toHaveBeenCalled();
  });
});

describe("a voice is always available", () => {
  it("counts the worker's built-in voice even when no online voice is set up", () => {
    process.env.DISABLE_FREE_TTS = "1";
    h.state.azure = false;
    expect(onlineVoiceAvailable()).toBe(false);
    expect(voiceAvailable()).toBe(true);
  });

  it("knows when an online voice can be tried first", () => {
    h.state.azure = true;
    expect(onlineVoiceAvailable()).toBe(true);
  });

  it("keeps the hand-over note and the worker's failure apart, so a failure is not retried forever", () => {
    expect(WORKER_VOICE_NOTE).not.toContain(WORKER_VOICE_FAILED);
    // The queue also picks up posts an online voice left failed; the worker's
    // own failure must not look like one of those.
    expect(WORKER_VOICE_FAILED.startsWith("Voice generation failed")).toBe(false);
  });
});
