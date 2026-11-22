import { describe, expect, it } from "vitest";
import { piperArgs, piperModelFor, piperText, wavToMp3Args } from "@/lib/media/piper";

describe("piperText", () => {
  it("strips markup and markdown and collapses whitespace", () => {
    expect(piperText("<speak>Hello</speak>  **world**\n\n# Heading")).toBe("Hello world Heading");
    expect(piperText("Line one.\nLine two.")).toBe("Line one. Line two.");
  });
  it("keeps sentence punctuation", () => {
    expect(piperText("What is AI? It helps!")).toBe("What is AI? It helps!");
  });
});

describe("piperArgs", () => {
  it("reads the model and writes a wav", () => {
    expect(piperArgs("/m/en.onnx", "/t/out.wav")).toEqual(["-m", "/m/en.onnx", "-f", "/t/out.wav", "--sentence_silence", "0.35"]);
  });
});

describe("wavToMp3Args", () => {
  it("encodes mp3 at 128k", () => {
    expect(wavToMp3Args("/t/a.wav", "/t/a.mp3")).toEqual(["-y", "-i", "/t/a.wav", "-c:a", "libmp3lame", "-b:a", "128k", "/t/a.mp3"]);
  });
});

describe("piperModelFor", () => {
  const models = { en: "/m/en.onnx", hi: "/m/hi.onnx" };
  it("routes Hindi to the Hindi model and others to English", () => {
    expect(piperModelFor("Hindi", models)).toBe("/m/hi.onnx");
    expect(piperModelFor("हिंदी", models)).toBe("/m/hi.onnx");
    expect(piperModelFor("English", models)).toBe("/m/en.onnx");
  });
  it("returns null when the needed model is missing", () => {
    expect(piperModelFor("Hindi", { en: "/m/en.onnx", hi: null })).toBeNull();
    expect(piperModelFor("English", { en: null, hi: null })).toBeNull();
  });
});
