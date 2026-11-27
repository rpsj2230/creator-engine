// Helpers for Kokoro — a small, high-quality open-source neural TTS (Apache-2.0).
// Like Piper it runs offline in the render worker, but English (the channel's
// primary language) is where it sounds best. Only the pure, testable parts live
// here; inference runs via scripts/kokoro_tts.py (kokoro-onnx, CPU).

const DEVANAGARI = /hindi|[ऀ-ॿ]/i;

// The Kokoro voice to use for a post's language.
export function kokoroVoiceFor(language: string, voices: { en: string; hi: string }): string {
  return DEVANAGARI.test(language) ? voices.hi : voices.en;
}

// Kokoro's language code used for phonemization.
export function kokoroLangCode(language: string): string {
  return DEVANAGARI.test(language) ? "hi" : "en-us";
}

// Arguments for scripts/kokoro_tts.py; the text itself is passed on stdin.
// With `segments`, the text on stdin is a JSON list (one entry per scene) and
// the script reports how long each part came out.
export function kokoroArgs(opts: { script: string; model: string; voices: string; voice: string; lang: string; out: string; segments?: boolean; speed?: number }): string[] {
  return [
    opts.script,
    "--model", opts.model,
    "--voices", opts.voices,
    "--voice", opts.voice,
    "--lang", opts.lang,
    "--out", opts.out,
    ...(opts.speed && opts.speed !== 1 ? ["--speed", String(opts.speed)] : []),
    ...(opts.segments ? ["--segments"] : []),
  ];
}

// The scene lengths the script printed on its last line, or null if it did
// not (an older script, or a line that is not what was expected).
export function parseSceneSeconds(stdout: string, expected: number): number[] | null {
  const line = stdout.trim().split(/\r?\n/).pop() ?? "";
  try {
    const durations = (JSON.parse(line) as { durations?: unknown }).durations;
    if (!Array.isArray(durations) || durations.length !== expected) return null;
    const seconds = durations.map(Number);
    return seconds.every((n) => Number.isFinite(n) && n > 0) ? seconds : null;
  } catch {
    return null;
  }
}
