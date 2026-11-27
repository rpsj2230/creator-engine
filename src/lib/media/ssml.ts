// The speaking script (SSML) for Azure neural voices. Pure and escaped, so a
// script with quotes or ampersands can never break the request.

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// A rate of 1.0 is normal; Azure wants it as a signed percentage.
export function ratePercent(rate: number): string {
  const pct = Math.round((Math.min(2, Math.max(0.5, rate)) - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

export function buildSsml(script: string, opts: { locale: string; voice: string; rate: number }): string {
  const body = script
    .split(/\n{2,}|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `<s>${escapeXml(s)}</s>`)
    .join("");
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escapeXml(opts.locale)}">` +
    `<voice name="${escapeXml(opts.voice)}"><prosody rate="${ratePercent(opts.rate)}">${body}</prosody></voice></speak>`
  );
}

// Which voice to use, by the post's language and the brand's voice settings.
export function voiceFor(language: string, kit: { voice_locale: string; voice_name: string; hindi_voice_name: string }): { locale: string; voice: string } {
  if (/hindi|[ऀ-ॿ]/i.test(language)) return { locale: "hi-IN", voice: kit.hindi_voice_name };
  return { locale: kit.voice_locale, voice: kit.voice_name };
}

// Common Indian neural voices, offered in the Brand Kit.
export const VOICES = {
  english: [
    { id: "en-US-AvaMultilingualNeural", label: "Ava (warm & natural · also speaks Hindi)" },
    { id: "en-US-AndrewMultilingualNeural", label: "Andrew (warm male · also speaks Hindi)" },
    { id: "en-IN-NeerjaNeural", label: "Neerja (Indian English, female)" },
    { id: "en-IN-PrabhatNeural", label: "Prabhat (Indian English, male)" },
    { id: "en-US-AriaNeural", label: "Aria (US English, female)" },
    { id: "en-US-GuyNeural", label: "Guy (US English, male)" },
  ],
  hindi: [
    { id: "hi-IN-SwaraNeural", label: "Swara (Hindi, female)" },
    { id: "hi-IN-MadhurNeural", label: "Madhur (Hindi, male)" },
  ],
};
