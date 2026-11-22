import "server-only";
import { createHash, randomBytes } from "node:crypto";

// Free neural text-to-speech using Microsoft Edge's "Read Aloud" service — the
// same neural voices as Azure (en-IN, hi-IN, …), with no key, no account and no
// quota. It is an UNOFFICIAL endpoint, so it is used only as a fallback behind
// Azure: if it ever changes or is blocked, the primary Azure path is unaffected.
//
// Protocol: a WebSocket where we send a config frame and an SSML frame, then
// receive binary audio frames until a "turn.end" text frame. Each binary frame
// is [2-byte big-endian header length][header text][audio bytes].

const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const WSS_BASE = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";
// Loosely validated by the service; a recent Edge build string.
const GEC_VERSION = "1-131.0.2903.112";
const OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

// Edge requires a rolling security token in the query string: SHA-256 of a
// Windows FILETIME tick count (rounded down to 5 minutes) joined with the
// trusted client token. BigInt keeps the 100-ns tick count exact.
export function secMsGecToken(nowMs: number = Date.now()): string {
  const WIN_EPOCH = BigInt(11_644_473_600); // seconds between the Unix and Windows epochs
  const FIVE_MIN = BigInt(300);
  const TICKS_PER_SEC = BigInt(10_000_000); // 100-nanosecond intervals per second
  let ticks = BigInt(Math.floor(nowMs / 1000)) + WIN_EPOCH;
  ticks -= ticks % FIVE_MIN; // round down to the nearest 5 minutes
  ticks *= TICKS_PER_SEC;
  return createHash("sha256").update(ticks.toString() + TRUSTED_CLIENT_TOKEN, "ascii").digest("hex").toUpperCase();
}

// Splits one binary frame into its header and, when it carries audio, the audio
// bytes. Pure, so the framing can be tested without a socket.
export function parseAudioChunk(data: Uint8Array): { isAudio: boolean; audio: Uint8Array | null } {
  if (data.length < 2) return { isAudio: false, audio: null };
  const headerLen = (data[0] << 8) | data[1];
  const headerEnd = 2 + headerLen;
  if (headerEnd > data.length) return { isAudio: false, audio: null };
  const header = new TextDecoder().decode(data.subarray(2, headerEnd));
  if (!/Path:\s*audio/i.test(header)) return { isAudio: false, audio: null };
  return { isAudio: true, audio: data.subarray(headerEnd) };
}

function configFrame(): string {
  return (
    `X-Timestamp:${new Date().toISOString()}\r\n` +
    `Content-Type:application/json; charset=utf-8\r\n` +
    `Path:speech.config\r\n\r\n` +
    `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"${OUTPUT_FORMAT}"}}}}`
  );
}

function ssmlFrame(ssml: string, requestId: string): string {
  return (
    `X-RequestId:${requestId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `X-Timestamp:${new Date().toISOString()}\r\n` +
    `Path:ssml\r\n\r\n${ssml}`
  );
}

function concat(chunks: Uint8Array[]): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out.buffer;
}

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  Origin: "chrome-extension://jdiccldimpstbhdlagmgfgjlpjeklpaep",
  "Accept-Language": "en-US,en;q=0.9",
  Pragma: "no-cache",
  "Cache-Control": "no-cache",
};

// Narrates the given SSML and returns MP3 bytes. The SSML carries the voice
// (<voice name="…">), so the same SSML built for Azure is reused unchanged.
export async function synthesizeEdge(ssml: string): Promise<ArrayBuffer> {
  const connectionId = randomBytes(16).toString("hex");
  const requestId = randomBytes(16).toString("hex");
  const url =
    `${WSS_BASE}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${secMsGecToken()}&Sec-MS-GEC-Version=${GEC_VERSION}&ConnectionId=${connectionId}`;

  return new Promise<ArrayBuffer>((resolve, reject) => {
    let ws: WebSocket;
    try {
      // Node's global WebSocket (undici) accepts a headers option; the DOM
      // typings do not model it, hence the cast. The security gate is the
      // Sec-MS-GEC query param, so the call still works if headers are ignored.
      ws = new WebSocket(url, { headers: HEADERS } as unknown as string[]);
    } catch {
      reject(new Error("free voice: could not open a connection"));
      return;
    }
    ws.binaryType = "arraybuffer";

    const chunks: Uint8Array[] = [];
    let settled = false;
    const finish = (err: Error | null, out?: ArrayBuffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* already closing */
      }
      if (err) reject(err);
      else resolve(out as ArrayBuffer);
    };
    const timer = setTimeout(() => finish(new Error("free voice: timed out")), 60_000);

    ws.onopen = () => {
      try {
        ws.send(configFrame());
        ws.send(ssmlFrame(ssml, requestId));
      } catch {
        finish(new Error("free voice: could not send the request"));
      }
    };
    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") {
        if (event.data.includes("Path:turn.end")) {
          if (chunks.length === 0) finish(new Error("free voice: no audio was returned"));
          else finish(null, concat(chunks));
        }
        return;
      }
      const { audio } = parseAudioChunk(new Uint8Array(event.data as ArrayBuffer));
      if (audio && audio.length > 0) chunks.push(audio);
    };
    ws.onerror = () => finish(new Error("free voice: connection error"));
    ws.onclose = (event: CloseEvent) => {
      if (chunks.length > 0) finish(null, concat(chunks));
      else finish(new Error(`free voice: connection closed (${event.code || "no code"})`));
    };
  });
}
