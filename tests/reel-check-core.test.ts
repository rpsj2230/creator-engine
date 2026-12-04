import { describe, expect, it } from "vitest";
import { reelProblems, topLevelBoxes, type ProbeSummary } from "@/lib/social/reel-check-core";

const good: ProbeSummary = {
  container: "mov,mp4,m4a,3gp,3g2,mj2",
  seconds: 52.4,
  bytes: 30_000_000,
  bitRate: 4_600_000,
  video: { codec: "h264", profile: "High", pixFmt: "yuv420p", width: 1080, height: 1920, fps: "30/1", bitRate: 4_400_000, fieldOrder: "progressive" },
  audio: { codec: "aac", sampleRate: 48_000, channels: 2, bitRate: 192_000 },
};
const box = (type: string, size: number): number[] => [(size >>> 24) & 255, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...type.split("").map((c) => c.charCodeAt(0)), ...new Array(Math.max(0, Math.min(size, 64) - 8)).fill(0)];

describe("Instagram's Reel requirements", () => {
  it("a file made by the app's encoder meets them", () => {
    expect(reelProblems(good, [{ type: "ftyp", size: 32 }, { type: "moov", size: 9000 }, { type: "mdat", size: 1 }])).toEqual([]);
  });
  it("names each requirement a file misses", () => {
    const bad: ProbeSummary = { ...good, seconds: 2, video: { ...good.video, codec: "vp9", pixFmt: "yuv444p", fps: "120/1" }, audio: { codec: "opus", sampleRate: 96_000, channels: 6, bitRate: 0 } };
    const problems = reelProblems(bad, [{ type: "ftyp", size: 32 }, { type: "mdat", size: 100 }, { type: "moov", size: 100 }]);
    expect(problems).toEqual([
      "2.0 s long (3 s to 15 min)",
      "video codec vp9 (H.264 or HEVC)",
      "pixel format yuv444p (4:2:0 needed)",
      "120.00 frames a second (23 to 60)",
      "sound codec opus (AAC needed)",
      "sound at 96000 Hz (48,000 at most)",
      "6 sound channels (mono or stereo)",
      "the index (moov) is at the end of the file, not the start",
    ]);
  });
  it("a file without sound is flagged", () => {
    expect(reelProblems({ ...good, audio: null }, [])).toEqual(["no sound track"]);
  });
});

describe("reading the file's layout from its first bytes", () => {
  it("lists the top-level boxes in order", () => {
    const bytes = new Uint8Array([...box("ftyp", 24), ...box("moov", 40), ...box("mdat", 16)]);
    expect(topLevelBoxes(bytes).map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);
  });
  it("stops at bytes that are not a box", () => {
    expect(topLevelBoxes(new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0]))).toEqual([]);
  });
});
