import { describe, expect, it } from "vitest";
import { kokoroArgs, kokoroLangCode, kokoroVoiceFor } from "@/lib/media/kokoro";

const voices = { en: "af_heart", hi: "hf_alpha" };

describe("kokoroVoiceFor", () => {
  it("uses the English voice by default and the Hindi voice for Hindi", () => {
    expect(kokoroVoiceFor("English", voices)).toBe("af_heart");
    expect(kokoroVoiceFor("Hindi", voices)).toBe("hf_alpha");
    expect(kokoroVoiceFor("हिंदी", voices)).toBe("hf_alpha");
  });
});

describe("kokoroLangCode", () => {
  it("maps language to Kokoro's phonemizer code", () => {
    expect(kokoroLangCode("English")).toBe("en-us");
    expect(kokoroLangCode("Hindi")).toBe("hi");
  });
});

describe("kokoroArgs", () => {
  it("builds the python invocation (text goes on stdin)", () => {
    expect(
      kokoroArgs({ script: "/s/k.py", model: "/m/k.onnx", voices: "/m/v.bin", voice: "af_heart", lang: "en-us", out: "/t/o.wav" }),
    ).toEqual(["/s/k.py", "--model", "/m/k.onnx", "--voices", "/m/v.bin", "--voice", "af_heart", "--lang", "en-us", "--out", "/t/o.wav"]);
  });
});
