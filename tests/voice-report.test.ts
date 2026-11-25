import { describe, expect, it } from "vitest";
import { engineFor, ownVoiceCheck, parseEngines, voiceChoiceCheck, voiceEnginesCheck, type VoiceReport } from "@/lib/media/voice-report-core";
import { BUILT_IN_VOICES } from "@/lib/media/builtin-voices";

const now = new Date("2026-11-24T12:00:00Z");
const allOk: VoiceReport = {
  at: "2026-11-24T11:30:00Z",
  engines: { kokoro_en: { state: "ok", seconds: 3.1 }, kokoro_hi: { state: "ok" }, pocket: { state: "ok" }, indus: { state: "ok" }, piper_en: { state: "ok" }, piper_hi: { state: "ok" }, own_voice: { state: "not_set_up" } },
};
const voice = (key: string) => BUILT_IN_VOICES.find((v) => v.key === key)!;

describe("reading the worker's voice report", () => {
  it("keeps known engines and states, and drops everything else", () => {
    const engines = parseEngines({ kokoro_en: { state: "ok", seconds: 3.456 }, indus: { state: "failed", detail: "  model\nmissing " }, hacked: { state: "ok" }, pocket: { state: "great" }, own_voice: { state: "not_set_up" } });
    expect(engines).toEqual({ kokoro_en: { state: "ok", seconds: 3.46 }, indus: { state: "failed", detail: "model missing" }, own_voice: { state: "not_set_up" } });
    expect(parseEngines(null)).toEqual({});
    expect(parseEngines("ok")).toEqual({});
  });

  it("knows which engine stands behind each voice", () => {
    expect(engineFor(voice("indian_male"))).toBe("kokoro_en");
    expect(engineFor(voice("hindi_male"))).toBe("kokoro_hi");
    expect(engineFor(voice("pocket_george"))).toBe("pocket");
    expect(engineFor(voice("indus_inaya"))).toBe("indus");
    expect(engineFor(voice("own_voice"))).toBe("own_voice");
  });
});

describe("the voice entries of the system check", () => {
  it("names the chosen voices and their engines", () => {
    const check = voiceChoiceCheck({ builtInVoice: "", builtInVoiceHindi: "indus_inaya" }, allOk);
    expect(check.state).toBe("ok");
    expect(check.detail).toContain("Microsoft: Neerja (Indian English, female) (Microsoft Read Aloud, with the built-in voice if it cannot record)");
    expect(check.detail).toContain("Hindi and Hinglish, female (Inaya) (Indus Pocket TTS)");
  });

  it("warns when the engine behind a chosen voice could not record", () => {
    const report: VoiceReport = { ...allOk, engines: { ...allOk.engines, indus: { state: "failed", detail: "model files missing" } } };
    const check = voiceChoiceCheck({ builtInVoiceHindi: "indus_inaya" }, report);
    expect(check.state).toBe("attention");
    expect(check.detail).toContain("model files missing");
    expect(check.detail).toContain("Posts are still voiced");
    // The same failure does not matter to a brand that chose other voices.
    expect(voiceChoiceCheck({}, report).state).toBe("ok");
  });

  it("explains what the owner's own voice still needs", () => {
    const noRecording = voiceChoiceCheck({ builtInVoice: "own_voice" }, allOk);
    expect(noRecording.state).toBe("attention");
    expect(noRecording.detail).toContain("no recording of you is selected");
    const noToken = voiceChoiceCheck({ builtInVoice: "own_voice", ownVoiceAssetId: "a" }, allOk);
    expect(noToken.state).toBe("attention");
    expect(noToken.detail).toContain("HF_TOKEN secret is not set");
    const ready = voiceChoiceCheck({ builtInVoice: "own_voice", ownVoiceAssetId: "a" }, { ...allOk, engines: { ...allOk.engines, own_voice: { state: "ok" } } });
    expect(ready.state).toBe("ok");
  });

  it("reports the engines from the last check", () => {
    expect(voiceEnginesCheck(null, now).state).toBe("off");
    const ok = voiceEnginesCheck(allOk, now);
    expect(ok.state).toBe("ok");
    expect(ok.detail).toContain("Checked 30 minutes ago");
    expect(ok.detail).toContain("Hindi and Hinglish voice (Indus): records");
    const oneDown = voiceEnginesCheck({ ...allOk, engines: { ...allOk.engines, pocket: { state: "failed", detail: "out of memory" } } }, now);
    expect(oneDown.state).toBe("attention");
    expect(oneDown.detail).toContain("could not record (out of memory)");
    const bothDown = voiceEnginesCheck({ ...allOk, engines: { ...allOk.engines, kokoro_en: { state: "failed" }, piper_en: { state: "failed" } } }, now);
    expect(bothDown.state).toBe("problem");
  });

  it("treats the owner's own voice as optional", () => {
    expect(ownVoiceCheck({}, null).state).toBe("off");
    expect(ownVoiceCheck({}, allOk).fix).toContain("HF_TOKEN");
    expect(ownVoiceCheck({}, { ...allOk, engines: { ...allOk.engines, own_voice: { state: "ok" } } }).state).toBe("ok");
    const refused = { ...allOk, engines: { ...allOk.engines, own_voice: { state: "failed" as const, detail: "403" } } };
    expect(ownVoiceCheck({}, refused).state).toBe("off");
    expect(ownVoiceCheck({ builtInVoice: "own_voice" }, refused).state).toBe("attention");
  });
});
