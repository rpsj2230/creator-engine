import "server-only";
import { azureConfigured, synthesize } from "./azure-tts";
import { synthesizeEdge } from "./edge-tts";

// Text-to-speech with automatic fallback. Azure (the Free F0 tier) is the
// primary engine for quality; the free Edge "Read Aloud" engine stands in when
// Azure is not configured, is rate-limited (the monthly cap), or fails. This
// keeps voiceovers working at $0 with no card, while preferring Azure quality.

export type TtsEngine = "azure" | "edge";

// The free fallback can be turned off to run Azure-only (DISABLE_FREE_TTS=1).
export function edgeEnabled(): boolean {
  return process.env.DISABLE_FREE_TTS !== "1";
}

// True when an online engine can be tried from the app itself.
export function onlineVoiceAvailable(): boolean {
  return azureConfigured() || edgeEnabled();
}

// A voice is always available: when no online engine answers, the render
// worker records the voiceover with the built-in open-source voice, which
// needs no account and no setup.
export function voiceAvailable(): boolean {
  return true;
}

// The order engines are tried, given what is configured. Pure and tested.
export function plannedEngines(opts: { azure: boolean; edge: boolean }): TtsEngine[] {
  const order: TtsEngine[] = [];
  if (opts.azure) order.push("azure");
  if (opts.edge) order.push("edge");
  return order;
}

// Human label for the engine that produced a clip, for notifications.
export function engineLabel(engine: TtsEngine): string {
  return engine === "azure" ? "Azure neural voice" : "free neural voice (Edge)";
}

// Narrates SSML, trying each available engine in order and returning the audio
// plus which engine produced it. Throws only if every engine failed.
export async function synthesizeSpeech(ssml: string): Promise<{ audio: ArrayBuffer; engine: TtsEngine }> {
  const engines = plannedEngines({ azure: azureConfigured(), edge: edgeEnabled() });
  if (engines.length === 0) {
    throw new Error("No voice engine is available. Set up Azure Speech, or enable the free fallback.");
  }
  const errors: string[] = [];
  for (const engine of engines) {
    try {
      const audio = engine === "azure" ? await synthesize(ssml) : await synthesizeEdge(ssml);
      if (audio.byteLength === 0) throw new Error("returned empty audio");
      return { audio, engine };
    } catch (error) {
      errors.push(`${engine}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  throw new Error(`Voice generation failed. ${errors.join(" | ")}`);
}
