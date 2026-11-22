import { describe, expect, it } from "vitest";
import { estimateSeconds, planScenes, splitSentences, toCaption, totalSeconds } from "@/lib/media/scenes";
import { buildSsml, ratePercent, voiceFor } from "@/lib/media/ssml";
import { buildRenderSpec } from "@/lib/media/render-spec";

describe("scenes", () => {
  it("splits sentences keeping terminators", () => {
    expect(splitSentences("Hello world. How are you? Fine!")).toEqual(["Hello world.", "How are you?", "Fine!"]);
  });
  it("estimates duration from word count with a floor", () => {
    expect(estimateSeconds("one two three four five")).toBeCloseTo(2, 1);
    expect(estimateSeconds("hi")).toBe(1.8);
  });
  it("makes a short multi-line caption", () => {
    const cap = toCaption("This is a reasonably long sentence that should wrap onto a few lines nicely.");
    expect(cap.split("\n").length).toBeLessThanOrEqual(3);
    cap.split("\n").forEach((line) => expect(line.length).toBeLessThanOrEqual(26));
  });
  it("keeps the hook as its own scene and caps scene length", () => {
    const script = "What is an AI agent? It is a program that can take actions for you. It can read your email, draft replies, and update a sheet. Think of it as an assistant that actually does the task.";
    const scenes = planScenes(script);
    expect(scenes[0].narration).toBe("What is an AI agent?");
    scenes.forEach((s) => expect(s.seconds).toBeLessThanOrEqual(7));
    expect(totalSeconds(scenes)).toBeGreaterThan(0);
    expect(scenes.map((s, i) => s.index === i).every(Boolean)).toBe(true);
  });
});

describe("ssml", () => {
  it("expresses rate as a signed percentage", () => {
    expect(ratePercent(1)).toBe("+0%");
    expect(ratePercent(1.1)).toBe("+10%");
    expect(ratePercent(0.9)).toBe("-10%");
  });
  it("escapes the script and wraps each sentence", () => {
    const ssml = buildSsml('Rent is S$2,000 & "cheap". Really?', { locale: "en-IN", voice: "en-IN-NeerjaNeural", rate: 1 });
    expect(ssml).toContain('xml:lang="en-IN"');
    expect(ssml).toContain('name="en-IN-NeerjaNeural"');
    expect(ssml).toContain("&amp;");
    expect(ssml).toContain("&quot;");
    expect(ssml).not.toContain('"cheap"'); // raw quotes were escaped
    expect((ssml.match(/<s>/g) ?? []).length).toBe(2);
  });
  it("picks the Hindi voice for a Hindi post", () => {
    const kit = { voice_locale: "en-IN", voice_name: "en-IN-NeerjaNeural", hindi_voice_name: "hi-IN-SwaraNeural" };
    expect(voiceFor("Hindi", kit)).toEqual({ locale: "hi-IN", voice: "hi-IN-SwaraNeural" });
    expect(voiceFor("English", kit)).toEqual({ locale: "en-IN", voice: "en-IN-NeerjaNeural" });
  });
});

describe("render spec", () => {
  const kit = {
    background_color: "#04050c", accent_color: "#38bdf8", text_color: "#ffffff", heading_font: "Inter",
    watermark_enabled: true, watermark_position: "bottom_right" as const, watermark_opacity: 0.85, watermark_scale: 0.14, watermark_margin: 0.04,
  };
  it("builds a spec with scenes, audio and a watermark", () => {
    const spec = buildRenderSpec({
      frame: { width: 1080, height: 1920 },
      kit,
      audioUrl: "https://x/audio.mp3",
      watermarkUrl: "https://x/wm.png",
      scenes: [{ caption: "Hook", seconds: 3, mediaUrl: "https://x/clip.mp4", mediaKind: "video" }, { caption: "Point", seconds: 4 }],
    });
    expect(spec.width).toBe(1080);
    expect(spec.scenes).toHaveLength(2);
    expect(spec.scenes[1].mediaUrl).toBeNull();
    expect(spec.watermark?.url).toBe("https://x/wm.png");
  });
  it("omits the watermark when disabled or missing", () => {
    expect(buildRenderSpec({ frame: { width: 1080, height: 1920 }, kit: { ...kit, watermark_enabled: false }, audioUrl: "a", watermarkUrl: "w", scenes: [] }).watermark).toBeNull();
    expect(buildRenderSpec({ frame: { width: 1080, height: 1920 }, kit, audioUrl: "a", watermarkUrl: null, scenes: [] }).watermark).toBeNull();
  });
});
