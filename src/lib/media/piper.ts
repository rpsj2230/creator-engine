// Helpers for Piper — a fully offline, open-source neural TTS used as the
// deepest voice fallback (behind Azure and the free Edge engine). Piper runs as
// a binary in the GitHub Actions render worker, so only its pure, testable parts
// live here: preparing the text, the binary's arguments, and the wav→mp3 step.

// Piper speaks plain text from stdin, so strip any markup and collapse whitespace.
export function piperText(script: string): string {
  return script
    .replace(/<[^>]+>/g, " ") // any SSML/HTML tags
    .replace(/[*_`#>|]+/g, " ") // markdown emphasis / headings / quotes
    .replace(/\s+/g, " ")
    .trim();
}

// Arguments for the piper binary: read text from stdin, write a wav file.
export function piperArgs(modelPath: string, outWav: string): string[] {
  return ["-m", modelPath, "-f", outWav, "--sentence_silence", "0.35"];
}

// FFmpeg arguments to convert Piper's wav to the mp3 the app stores.
export function wavToMp3Args(inWav: string, outMp3: string): string[] {
  return ["-y", "-i", inWav, "-c:a", "libmp3lame", "-b:a", "128k", outMp3];
}

// Chooses the Piper voice model for a post's language. Hindi uses the Hindi
// model when one is configured; everything else uses the English model. Returns
// null when no suitable model is available, so the caller can report it clearly.
export function piperModelFor(language: string, models: { en: string | null; hi: string | null }): string | null {
  // Match the word "hindi" or any Devanagari text (covers हिंदी and हिन्दी).
  if (/hindi|[ऀ-ॿ]/i.test(language)) return models.hi || null;
  return models.en || null;
}
