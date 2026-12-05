// Instagram's published requirements for a Reel's video file (Instagram
// Graph API, "Reels specifications"), checked against what ffprobe reports.
// Used by scripts/check-post-video.ts to explain a "processing ERROR". Pure:
// tested directly.

export type ProbeSummary = {
  container: string;
  seconds: number;
  bytes: number;
  bitRate: number;
  video: { codec: string; profile: string; pixFmt: string; width: number; height: number; fps: string; bitRate: number; fieldOrder: string };
  audio: { codec: string; sampleRate: number; channels: number; bitRate: number } | null;
};

export type Box = { type: string; size: number };

export const REEL_LIMITS = {
  minSeconds: 3,
  maxSeconds: 15 * 60,
  maxBytes: 300 * 1024 * 1024,
  maxWidth: 1920,
  minFps: 23,
  maxFps: 60,
  maxVideoBitRate: 25_000_000,
  maxSampleRate: 48_000,
};

// The top-level boxes of an MP4/MOV file from its first bytes (ftyp, moov,
// mdat, ...): "moov" before "mdat" means the file can be read from the start.
export function topLevelBoxes(bytes: Uint8Array): Box[] {
  const boxes: Box[] = [];
  let at = 0;
  while (at + 8 <= bytes.length && boxes.length < 16) {
    let size = ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (!/^[\x20-\x7e]{4}$/.test(type)) break;
    if (size === 1 && at + 16 <= bytes.length) {
      // 64-bit size: only the low 32 bits matter for files under 4 GB.
      size = ((bytes[at + 12] << 24) >>> 0) + (bytes[at + 13] << 16) + (bytes[at + 14] << 8) + bytes[at + 15];
    }
    boxes.push({ type, size });
    if (size < 8) break;
    at += size;
  }
  return boxes;
}

const fpsOf = (rate: string): number => {
  const [n, d] = rate.split("/").map(Number);
  return d ? n / d : n;
};

// What in the file is outside Instagram's requirements (empty when it meets them).
export function reelProblems(p: ProbeSummary, boxes: readonly Box[]): string[] {
  const out: string[] = [];
  const L = REEL_LIMITS;
  if (!/mp4|mov/.test(p.container)) out.push(`container ${p.container || "unknown"} (MP4 or MOV needed)`);
  if (p.seconds < L.minSeconds || p.seconds > L.maxSeconds) out.push(`${p.seconds.toFixed(1)} s long (3 s to 15 min)`);
  if (p.bytes > L.maxBytes) out.push(`${(p.bytes / 1e6).toFixed(0)} MB (300 MB at most)`);
  if (!["h264", "hevc"].includes(p.video.codec)) out.push(`video codec ${p.video.codec || "none"} (H.264 or HEVC)`);
  if (p.video.pixFmt && !/^yuv(j)?420p$/.test(p.video.pixFmt)) out.push(`pixel format ${p.video.pixFmt} (4:2:0 needed)`);
  if (p.video.width > L.maxWidth) out.push(`${p.video.width} pixels wide (1920 at most)`);
  const fps = fpsOf(p.video.fps);
  if (!(fps >= L.minFps && fps <= L.maxFps)) out.push(`${Number.isFinite(fps) ? fps.toFixed(2) : "unknown"} frames a second (23 to 60)`);
  if (p.video.bitRate > L.maxVideoBitRate) out.push(`video ${(p.video.bitRate / 1e6).toFixed(1)} Mbit/s (25 at most)`);
  if (p.video.fieldOrder && !["progressive", "unknown"].includes(p.video.fieldOrder)) out.push(`interlaced (${p.video.fieldOrder}); progressive needed`);
  if (!p.audio) out.push("no sound track");
  else {
    if (p.audio.codec !== "aac") out.push(`sound codec ${p.audio.codec} (AAC needed)`);
    if (p.audio.sampleRate > L.maxSampleRate) out.push(`sound at ${p.audio.sampleRate} Hz (48,000 at most)`);
    if (p.audio.channels < 1 || p.audio.channels > 2) out.push(`${p.audio.channels} sound channels (mono or stereo)`);
  }
  const moov = boxes.findIndex((b) => b.type === "moov");
  const mdat = boxes.findIndex((b) => b.type === "mdat");
  if (mdat >= 0 && (moov < 0 || moov > mdat)) out.push("the index (moov) is at the end of the file, not the start");
  return out;
}

// A cover image's format and size from its first bytes (JPEG or PNG).
export function imageSize(bytes: Uint8Array): { format: "JPEG" | "PNG"; width: number; height: number } | null {
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const w = ((bytes[16] << 24) >>> 0) + (bytes[17] << 16) + (bytes[18] << 8) + bytes[19];
    const h = ((bytes[20] << 24) >>> 0) + (bytes[21] << 16) + (bytes[22] << 8) + bytes[23];
    return { format: "PNG", width: w, height: h };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at++;
      continue;
    }
    const marker = bytes[at + 1];
    const length = (bytes[at + 2] << 8) + bytes[at + 3];
    // Start-of-frame markers (baseline, progressive, ...) carry the size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { format: "JPEG", height: (bytes[at + 5] << 8) + bytes[at + 6], width: (bytes[at + 7] << 8) + bytes[at + 8] };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) at += 2;
    else at += 2 + length;
  }
  return null;
}

// Instagram's cover (cover_url) requirements: a JPEG of at most 8 MB.
export function coverProblems(size: { format: string; width: number; height: number } | null, bytes: number): string[] {
  const out: string[] = [];
  if (!size) out.push("not a readable JPEG");
  else if (size.format !== "JPEG") out.push(`${size.format}, not JPEG`);
  if (bytes > 8 * 1024 * 1024) out.push(`${(bytes / 1e6).toFixed(1)} MB (8 MB at most)`);
  if (bytes === 0) out.push("empty file");
  return out;
}
