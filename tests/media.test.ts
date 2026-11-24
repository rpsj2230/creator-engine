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

import { spokenScript } from "@/lib/media/scenes";
import { LIBRARY } from "@/lib/content/library";

describe("sentences in real scripts", () => {
  it("splits Hindi at the Hindi full stop", () => {
    expect(splitSentences("विदेश में रहना मुश्किल नहीं है। बस कुछ आदतें चाहिए। आप क्या करते हैं?")).toEqual(["विदेश में रहना मुश्किल नहीं है।", "बस कुछ आदतें चाहिए।", "आप क्या करते हैं?"]);
  });
  it("does not split inside a decimal or after a list number", () => {
    expect(splitSentences("It takes 2.5 seconds. Try version 3.0 today.")).toEqual(["It takes 2.5 seconds.", "Try version 3.0 today."]);
    expect(splitSentences("1. Open a bank account. 2. Sort your housing.")).toEqual(["1. Open a bank account.", "2. Sort your housing."]);
  });
  it("still ends a sentence at a number that closes it", () => {
    expect(splitSentences("I moved in 2019. It was hard.")).toEqual(["I moved in 2019.", "It was hard."]);
  });
  it("keeps the Hindi full stop out of the on-screen caption", () => {
    expect(toCaption("बस कुछ आदतें चाहिए।")).toBe("बस कुछ आदतें चाहिए");
  });
});

describe("spokenScript", () => {
  it("leaves an ordinary script exactly as written", () => {
    const script = "Stop asking AI questions. Start giving it a brief.";
    expect(spokenScript(script)).toBe(script);
  });
  it("drops carousel slide separators and closes each line as a sentence", () => {
    const spoken = spokenScript("Three reads this week\n---\n1. A guide to renting\nShort and practical.\n---\nWhich one first?");
    expect(spoken).toBe("Three reads this week. 1. A guide to renting. Short and practical. Which one first?");
    expect(spoken).not.toContain("---");
  });
  it("closes Hindi slides with the Hindi full stop", () => {
    expect(spokenScript("पहली आदत\n---\nसमय तय कीजिए")).toBe("पहली आदत। समय तय कीजिए।");
  });
});

describe("every ready-made post makes a sensible video", () => {
  it.each(LIBRARY.map((p) => [p.key, p] as const))("%s", (_key, post) => {
    const scenes = planScenes(spokenScript(post.script));
    // Enough scenes to keep the picture moving (an image post is only a few
    // lines), none too long, nothing unspoken on screen.
    expect(scenes.length).toBeGreaterThanOrEqual(post.format === "image" ? 2 : 4);
    for (const scene of scenes) {
      expect(scene.seconds).toBeLessThanOrEqual(12);
      expect(scene.caption).not.toContain("---");
      expect(scene.caption.trim().length).toBeGreaterThan(0);
    }
    const total = totalSeconds(scenes);
    expect(total).toBeGreaterThan(post.format === "image" ? 4 : 8);
    expect(total).toBeLessThan(120);
  });
});
