import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { parseAudioChunk, secMsGecToken } from "@/lib/media/edge-tts";
import { engineLabel, plannedEngines } from "@/lib/media/tts";

const WIN = BigInt(11_644_473_600);
function windowStartMs(ms: number): number {
  let s = BigInt(Math.floor(ms / 1000));
  s -= (s + WIN) % BigInt(300); // align to the start of the 5-minute window
  return Number(s) * 1000;
}

describe("secMsGecToken", () => {
  it("is a 64-character uppercase hex string", () => {
    expect(secMsGecToken(1_700_000_000_000)).toMatch(/^[0-9A-F]{64}$/);
  });
  it("is stable within a 5-minute window and changes across it", () => {
    const base = windowStartMs(1_700_000_000_000);
    expect(secMsGecToken(base)).toBe(secMsGecToken(base + 299_000));
    expect(secMsGecToken(base)).not.toBe(secMsGecToken(base + 300_000));
  });
});

describe("parseAudioChunk", () => {
  function frame(header: string, audio: number[]): Uint8Array {
    const hb = new TextEncoder().encode(header);
    const out = new Uint8Array(2 + hb.length + audio.length);
    out[0] = (hb.length >> 8) & 0xff;
    out[1] = hb.length & 0xff;
    out.set(hb, 2);
    out.set(audio, 2 + hb.length);
    return out;
  }

  it("extracts the audio bytes from an audio frame", () => {
    const r = parseAudioChunk(frame("X-RequestId:abc\r\nPath:audio\r\n", [1, 2, 3, 4]));
    expect(r.isAudio).toBe(true);
    expect(Array.from(r.audio ?? [])).toEqual([1, 2, 3, 4]);
  });
  it("ignores non-audio frames", () => {
    const r = parseAudioChunk(frame("Path:turn.start\r\n", [9, 9]));
    expect(r.isAudio).toBe(false);
    expect(r.audio).toBeNull();
  });
  it("is safe on truncated frames", () => {
    expect(parseAudioChunk(new Uint8Array([0])).isAudio).toBe(false);
    expect(parseAudioChunk(new Uint8Array([0xff, 0xff, 1, 2])).isAudio).toBe(false);
  });
});

describe("plannedEngines", () => {
  it("prefers Azure, then the free fallback", () => {
    expect(plannedEngines({ azure: true, edge: true })).toEqual(["azure", "edge"]);
  });
  it("uses only what is available", () => {
    expect(plannedEngines({ azure: false, edge: true })).toEqual(["edge"]);
    expect(plannedEngines({ azure: true, edge: false })).toEqual(["azure"]);
    expect(plannedEngines({ azure: false, edge: false })).toEqual([]);
  });
  it("labels engines", () => {
    expect(engineLabel("azure")).toMatch(/azure/i);
    expect(engineLabel("edge")).toMatch(/free/i);
  });
});
