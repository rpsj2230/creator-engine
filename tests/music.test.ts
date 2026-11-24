import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isMusicPreset, MUSIC_AUTO, MUSIC_NONE, MUSIC_TRACKS, musicScores, musicUrl, pickMusic, resolveMusic } from "@/lib/media/music";
import { addNote, balance, createBuffer, echo, hz, peak, reverb, rng } from "../scripts/music/synth";
import { COMPOSITIONS } from "../scripts/music/tracks";

const root = path.resolve(import.meta.dirname, "..");

describe("built-in music catalogue", () => {
  it("has unique, URL-safe keys and a description for the owner", () => {
    const keys = MUSIC_TRACKS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of MUSIC_TRACKS) {
      expect(t.key).toMatch(/^[a-z0-9-]{1,40}$/);
      expect(t.title.length).toBeGreaterThan(2);
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.suits.length).toBeGreaterThan(0);
    }
  });

  it("ships an audio file and a composition for every track, and nothing extra", () => {
    for (const t of MUSIC_TRACKS) {
      const file = path.join(root, "public", "music", `${t.key}.mp3`);
      expect(existsSync(file), `${t.key}.mp3 is missing: run npx tsx scripts/make-music.ts`).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(200_000);
      // An MP3 frame sync or an ID3 tag at the very start.
      const head = readFileSync(file).subarray(0, 3);
      expect(head.toString("latin1") === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)).toBe(true);
      expect(typeof COMPOSITIONS[t.key]).toBe("function");
      expect(musicUrl(t.key)).toBe(`/music/${t.key}.mp3`);
    }
    expect(Object.keys(COMPOSITIONS).sort()).toEqual(MUSIC_TRACKS.map((t) => t.key).sort());
  });

  it("offers every topic at least two tracks, so automatic choice has variety", () => {
    for (const category of ["ai", "nri", "general"] as const) {
      expect(MUSIC_TRACKS.filter((t) => t.suits.includes(category)).length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("pickMusic", () => {
  it("returns no music for none, an empty value or an unknown preset", () => {
    expect(pickMusic(MUSIC_NONE, "a")).toBeNull();
    expect(pickMusic(null, "a")).toBeNull();
    expect(pickMusic(undefined, "a")).toBeNull();
    expect(pickMusic("not-a-track", "a")).toBeNull();
  });
  it("returns the chosen track when one is set", () => {
    expect(pickMusic("deep-think", "any-post", "nri")).toBe("deep-think");
  });
  it("on auto, keeps a post's track stable and varies it between posts", () => {
    expect(pickMusic(MUSIC_AUTO, "post-1", "ai")).toBe(pickMusic(MUSIC_AUTO, "post-1", "ai"));
    const picked = new Set(Array.from({ length: 60 }, (_, i) => pickMusic(MUSIC_AUTO, `post-${i}`, "general")));
    expect(picked.size).toBeGreaterThanOrEqual(3);
  });
  it("on auto, only picks tracks that suit the post's topic", () => {
    for (let i = 0; i < 80; i++) {
      const ai = MUSIC_TRACKS.find((t) => t.key === pickMusic(MUSIC_AUTO, `p${i}`, "ai"))!;
      const nri = MUSIC_TRACKS.find((t) => t.key === pickMusic(MUSIC_AUTO, `p${i}`, "nri"))!;
      expect(ai.suits).toContain("ai");
      expect(nri.suits).toContain("nri");
    }
  });
});

describe("automatic choice from the post's own words", () => {
  it("picks the track whose mood the words point to", () => {
    expect(pickMusic(MUSIC_AUTO, "p1", "ai", "The biggest mistake and the hidden risk: a warning about privacy and security.")).toBe("deep-think");
    expect(pickMusic(MUSIC_AUTO, "p1", "ai", "Automate your workflow: an AI agent, a prompt and the right tools for productivity.")).toBe("soft-pulse");
    expect(pickMusic(MUSIC_AUTO, "p1", "nri", "Diwali away from home: calling your parents and family in India.")).toBe("homeward");
  });
  it("is the same for every post id when the words are clear", () => {
    const text = "A warning: this mistake is a serious security risk.";
    expect(new Set(Array.from({ length: 30 }, (_, i) => pickMusic(MUSIC_AUTO, `post-${i}`, "ai", text)))).toEqual(new Set(["deep-think"]));
  });
  it("never leaves the tracks that suit the topic, whatever the words say", () => {
    // "homeward" does not suit an AI-pillar post, even if the script mentions family.
    const picked = pickMusic(MUSIC_AUTO, "p", "ai", "family home parents india festival diwali");
    expect(MUSIC_TRACKS.find((t) => t.key === picked)!.suits).toContain("ai");
  });
  it("rotates by post when the words say nothing, such as a Hindi script", () => {
    const hindi = "विदेश में रहकर भी परिवार से जुड़े रहना मुश्किल नहीं है।";
    expect(Math.max(...Object.values(musicScores(hindi)))).toBe(0);
    const picked = new Set(Array.from({ length: 60 }, (_, i) => pickMusic(MUSIC_AUTO, `post-${i}`, "nri", hindi)));
    expect(picked.size).toBeGreaterThanOrEqual(2);
  });
});

describe("resolveMusic", () => {
  const base = { seed: "post-1", category: "ai" as const, text: "" };
  it("follows the Brand Kit when the post has no choice of its own", () => {
    expect(resolveMusic({ ...base, kitPreset: "calm-focus" })).toEqual({ assetId: null, track: "calm-focus" });
    expect(resolveMusic({ ...base, kitPreset: "none" })).toEqual({ assetId: null, track: null });
    expect(resolveMusic({ ...base })).toEqual({ assetId: null, track: null });
  });
  it("prefers the kit's uploaded track over its built-in choice", () => {
    expect(resolveMusic({ ...base, kitPreset: "calm-focus", kitAssetId: "asset-1" })).toEqual({ assetId: "asset-1", track: null });
  });
  it("lets a choice on the post override everything in the kit", () => {
    expect(resolveMusic({ ...base, postPreset: "none", kitPreset: "auto", kitAssetId: "asset-1" })).toEqual({ assetId: null, track: null });
    expect(resolveMusic({ ...base, postPreset: "deep-think", kitAssetId: "asset-1" })).toEqual({ assetId: null, track: "deep-think" });
    expect(resolveMusic({ ...base, postPreset: "auto", kitPreset: "none" }).track).not.toBeNull();
  });
  it("ignores a post value it does not recognise and falls back to the kit", () => {
    expect(resolveMusic({ ...base, postPreset: "../etc", kitPreset: "soft-pulse" })).toEqual({ assetId: null, track: "soft-pulse" });
  });
});

describe("isMusicPreset", () => {
  it("accepts none, auto and real track keys only", () => {
    expect(isMusicPreset("none")).toBe(true);
    expect(isMusicPreset("auto")).toBe(true);
    expect(isMusicPreset("calm-focus")).toBe(true);
    expect(isMusicPreset("../etc/passwd")).toBe(false);
    expect(isMusicPreset("")).toBe(false);
    expect(isMusicPreset(null)).toBe(false);
  });
});

describe("synthesizer", () => {
  it("tunes notes to concert pitch", () => {
    expect(hz("A4")).toBeCloseTo(440, 6);
    expect(hz("A3")).toBeCloseTo(220, 6);
    expect(hz("C4")).toBeCloseTo(261.626, 2);
    expect(hz("Bb2")).toBeCloseTo(hz("A#2"), 6);
    expect(() => hz("H2")).toThrow();
  });
  it("is deterministic, including its random source", () => {
    const a = rng(7);
    const b = rng(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  it("wraps a note that runs past the end back to the start, so loops are seamless", () => {
    const buf = createBuffer(1, 4000);
    addNote(buf, { freq: 200, start: 0.8, attack: 0.05, duration: 0.2, release: 0.3, gain: 0.5 });
    // The note began at 0.8 s and lasts 0.55 s, so its tail must be at the start.
    expect(Math.max(...buf.left.subarray(0, 800).map(Math.abs))).toBeGreaterThan(0.05);
    // And the sample before the end leads smoothly into the first sample.
    const N = buf.left.length;
    let typical = 0;
    for (let i = 1; i < N; i++) typical = Math.max(typical, Math.abs(buf.left[i] - buf.left[i - 1]));
    expect(Math.abs(buf.left[0] - buf.left[N - 1])).toBeLessThanOrEqual(typical);
  });
  it("keeps effects seamless and the stereo image centred", () => {
    const buf = createBuffer(2, 4000);
    addNote(buf, { freq: 220, start: 1.5, attack: 0.01, duration: 0.05, release: 0.6, decay: 0.3, gain: 0.5, pan: -0.8 });
    echo(buf, { time: 0.25, feedback: 0.4, mix: 0.5 });
    reverb(buf, { mix: 0.4 });
    balance(buf);
    let l = 0;
    let r = 0;
    for (let i = 0; i < buf.left.length; i++) {
      l += buf.left[i] ** 2;
      r += buf.right[i] ** 2;
    }
    expect(l / r).toBeCloseTo(1, 3);
    // Echoes of a note struck near the end are heard at the start of the loop.
    expect(Math.max(...buf.left.subarray(0, 1200).map(Math.abs))).toBeGreaterThan(0.001);
    expect(Number.isFinite(peak(buf))).toBe(true);
  });
});

describe("compositions", () => {
  // Rendered at a low sample rate: enough to check length, level and the loop.
  it.each(MUSIC_TRACKS.map((t) => [t.key, t.seconds] as const))("%s renders to its catalogue length and loops without a jump", (key, seconds) => {
    const buf = COMPOSITIONS[key](2000);
    expect(buf.left.length / 2000).toBeCloseTo(seconds, 1);
    const top = peak(buf);
    expect(Number.isFinite(top)).toBe(true);
    expect(top).toBeGreaterThan(0.01);
    const N = buf.left.length;
    let typical = 0;
    for (let i = 1; i < N; i++) typical = Math.max(typical, Math.abs(buf.left[i] - buf.left[i - 1]));
    expect(Math.abs(buf.left[0] - buf.left[N - 1])).toBeLessThanOrEqual(typical);
  });
});
