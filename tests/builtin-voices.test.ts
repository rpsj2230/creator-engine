import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { BUILT_IN_VOICES, builtInVoice, DEFAULT_BUILT_IN_VOICE, isBuiltInVoice, isVoiceSpec, OWN_VOICE_KEY, OWN_VOICE_SPEC, STANDARD_VOICE, voiceEngine, voiceLanguage, voiceSampleUrl, voicesFor, voiceSpeed } from "@/lib/media/builtin-voices";
import { kokoroArgs } from "@/lib/media/kokoro";

describe("the built-in voices", () => {
  it("offers a choice for English and for Hindi, with unique keys", () => {
    expect(new Set(BUILT_IN_VOICES.map((v) => v.key)).size).toBe(BUILT_IN_VOICES.length);
    expect(voicesFor("English").length).toBeGreaterThanOrEqual(8);
    expect(voicesFor("Hindi").length).toBeGreaterThanOrEqual(2);
  });

  it("has a sample recording to play for every voice, except the owner's own", () => {
    expect(BUILT_IN_VOICES.filter((v) => v.seconds === 0).map((v) => v.key)).toEqual([OWN_VOICE_KEY]);
    for (const voice of BUILT_IN_VOICES.filter((v) => v.seconds > 0)) {
      const file = join(process.cwd(), "public", voiceSampleUrl(voice.key));
      expect(existsSync(file), voice.key).toBe(true);
      expect(statSync(file).size, voice.key).toBeGreaterThan(10_000);
    }
  });

  it("serves the samples from a folder the sign-in guard leaves open", () => {
    expect(voiceSampleUrl("indian_male")).toBe("/music/voices/indian_male.mp3");
  });

  it("describes every voice in a form that is safe to hand to the voice script", () => {
    for (const voice of BUILT_IN_VOICES) expect(isVoiceSpec(voice.spec), voice.key).toBe(true);
    expect(isVoiceSpec("hm_omega:0.6+bm_george:0.4")).toBe(true);
    expect(isVoiceSpec("af_heart; rm -rf /")).toBe(false);
    expect(isVoiceSpec("--model evil")).toBe(false);
    expect(isVoiceSpec("")).toBe(false);
  });

  it("uses a male voice until the owner chooses, Indian for English", () => {
    expect(builtInVoice("", "English").key).toBe("indian_male");
    expect(builtInVoice(null, "Hindi").key).toBe("hindi_male");
    expect(DEFAULT_BUILT_IN_VOICE.English).toMatch(/male/);
    expect(DEFAULT_BUILT_IN_VOICE.English).not.toMatch(/female/);
  });

  it("records a post in the voice chosen for its language", () => {
    expect(builtInVoice("british_male", "English").spec).toBe("bm_george");
    expect(builtInVoice("hindi_female", "Hindi")).toMatchObject({ spec: "hf_alpha", lang: "hi" });
    // A Hindi post never gets an English reading, whatever was chosen for English.
    expect(builtInVoice("british_male", "Hindi").lang).toBe("hi");
    expect(builtInVoice("no_such_voice", "English").key).toBe("indian_male");
  });

  it("tells Hindi posts from English ones", () => {
    expect(voiceLanguage("Hindi")).toBe("Hindi");
    expect(voiceLanguage("हिंदी")).toBe("Hindi");
    expect(voiceLanguage("English")).toBe("English");
    expect(voiceLanguage(null)).toBe("English");
  });

  it("keeps a standard voice for each language to fall back on", () => {
    expect(STANDARD_VOICE.English).toEqual({ spec: "af_heart", lang: "en-us" });
    expect(STANDARD_VOICE.Hindi.lang).toBe("hi");
  });

  it("keeps the reading speed natural", () => {
    expect(voiceSpeed(1)).toBe(1);
    expect(voiceSpeed(2)).toBe(1.2);
    expect(voiceSpeed(0.2)).toBe(0.85);
    expect(voiceSpeed("fast")).toBe(1);
  });

  it("passes a speed to the voice script only when it is not the normal one", () => {
    const base = { script: "k.py", model: "m", voices: "v", voice: "hm_omega", lang: "en-gb", out: "o.wav" };
    expect(kokoroArgs(base)).not.toContain("--speed");
    expect(kokoroArgs({ ...base, speed: 1.1 })).toEqual(expect.arrayContaining(["--speed", "1.1"]));
  });
});

describe("the second voice engine", () => {
  it("is used for its own voices and for the owner's voice, and the built-in engine for the rest", () => {
    expect(voiceEngine("pocket:george")).toBe("pocket");
    expect(voiceEngine(OWN_VOICE_SPEC)).toBe("pocket");
    expect(voiceEngine("hm_omega")).toBe("kokoro");
    expect(voiceEngine("hm_omega:0.6+bm_george:0.4")).toBe("kokoro");
  });
  it("offers its voices for English only, since it does not speak Hindi", () => {
    expect(BUILT_IN_VOICES.filter((v) => voiceEngine(v.spec) === "pocket").every((v) => v.language === "English")).toBe(true);
    expect(builtInVoice("pocket_george", "Hindi").lang).toBe("hi");
  });
  it("accepts only a plain voice name after the engine's prefix", () => {
    expect(isVoiceSpec("pocket:peter_yearsley")).toBe(true);
    expect(isVoiceSpec("pocket:../../etc/passwd")).toBe(false);
    expect(isVoiceSpec("pocket:george --voice x")).toBe(false);
  });
  it("keeps the recording chosen for the owner's own voice", () => {
    const id = "3f2b8c1e-5d47-4a9b-8e21-0c6d7f9a1b2c";
    expect(parseIdentity({ builtInVoice: OWN_VOICE_KEY, ownVoiceAssetId: id })).toMatchObject({ builtInVoice: OWN_VOICE_KEY, ownVoiceAssetId: id });
    expect(parseIdentity({ ownVoiceAssetId: "not an id" }).ownVoiceAssetId).toBeNull();
  });
});

describe("the voice choice in the Brand Kit", () => {
  it("is kept when valid and dropped when it names no voice", () => {
    const kept = parseIdentity({ builtInVoice: "indian_male_soft", builtInVoiceHindi: "hindi_female" });
    expect(kept.builtInVoice).toBe("indian_male_soft");
    expect(kept.builtInVoiceHindi).toBe("hindi_female");
    const dropped = parseIdentity({ builtInVoice: "hindi_male", builtInVoiceHindi: "british_male" });
    expect(dropped.builtInVoice).toBe("");
    expect(dropped.builtInVoiceHindi).toBe("");
    expect(isBuiltInVoice("hindi_male", "English")).toBe(false);
  });
});
