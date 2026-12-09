// What the worker last reported about its voice engines, and what that means
// for the voices the owner chose. Pure, so the wording is tested directly.

import { BUILT_IN_VOICES, builtInVoice, OWN_VOICE_SPEC, voiceEngine, type BuiltInVoice } from "./builtin-voices";
import type { Check } from "@/lib/system-check-core";

export type EngineState = "ok" | "failed" | "not_set_up";
export type EngineResult = { state: EngineState; seconds?: number; detail?: string };
export const ENGINE_KEYS = ["kokoro_en", "kokoro_hi", "pocket", "indus", "piper_en", "piper_hi", "own_voice"] as const;
export type EngineKey = (typeof ENGINE_KEYS)[number];
export type VoiceReport = { at: string; engines: Partial<Record<EngineKey, EngineResult>> };

export const ENGINE_LABEL: Record<EngineKey, string> = {
  kokoro_en: "built-in voice, English",
  kokoro_hi: "built-in voice, Hindi",
  pocket: "second engine (Pocket TTS)",
  indus: "Hindi and Hinglish voice (Indus)",
  piper_en: "safety-net voice, English",
  piper_hi: "safety-net voice, Hindi",
  own_voice: "copying your own voice",
};

// Reads what the worker sent. Anything unexpected is dropped rather than trusted.
export function parseEngines(raw: unknown): VoiceReport["engines"] {
  const out: VoiceReport["engines"] = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of ENGINE_KEYS) {
    const row = (raw as Record<string, unknown>)[key] as Record<string, unknown> | undefined;
    if (!row || (row.state !== "ok" && row.state !== "failed" && row.state !== "not_set_up")) continue;
    out[key] = {
      state: row.state,
      ...(Number(row.seconds) > 0 ? { seconds: Math.round(Number(row.seconds) * 100) / 100 } : {}),
      ...(typeof row.detail === "string" && row.detail.trim() ? { detail: row.detail.replace(/\s+/g, " ").trim().slice(0, 300) } : {}),
    };
  }
  return out;
}

// Which engine result says whether a chosen voice can record.
export function engineFor(voice: BuiltInVoice): EngineKey {
  if (voice.spec === OWN_VOICE_SPEC) return "own_voice";
  const engine = voiceEngine(voice.spec);
  if (engine === "pocket") return "pocket";
  if (engine === "indus") return "indus";
  return voice.language === "Hindi" ? "kokoro_hi" : "kokoro_en";
}

const ENGINE_NAME = { kokoro: "the built-in engine", pocket: "the second engine, Pocket TTS", indus: "Indus Pocket TTS", edge: "Microsoft Read Aloud, with the built-in voice if it cannot record", clone: "your cloned voice, for presenter videos" } as const;

type Choices = { builtInVoice?: string | null; builtInVoiceHindi?: string | null; ownVoiceAssetId?: string | null };
type VoiceCheck = Omit<Check, "stage">;

const agoText = (iso: string, now: Date): string => {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 2) return "just now";
  if (minutes < 90) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours < 36 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

// The voices the owner chose, and whether the engines behind them record.
export function voiceChoiceCheck(choices: Choices, report: VoiceReport | null): VoiceCheck {
  const english = builtInVoice(choices.builtInVoice, "English");
  const hindi = builtInVoice(choices.builtInVoiceHindi, "Hindi");
  const describe = (voice: BuiltInVoice) => `${voice.label} (${voice.spec === OWN_VOICE_SPEC ? "copied by the second engine" : ENGINE_NAME[voiceEngine(voice.spec)]})`;
  const base = `English posts are read by: ${describe(english)}. Hindi posts: ${describe(hindi)}. Change either in Settings → Voice.`;
  const failing = [english, hindi].filter((voice) => report?.engines[engineFor(voice)]?.state === "failed");
  const ownChosen = english.spec === OWN_VOICE_SPEC;

  if (ownChosen && !choices.ownVoiceAssetId) {
    return { id: "voice_choice", label: "Chosen voices", state: "attention", detail: `${base} “My own voice” is chosen but no recording of you is selected, so the built-in voice reads instead.`, fix: "Settings → Voice → choose the recording of your voice and tick the confirmation, then Save.", href: "/settings#voice" };
  }
  if (ownChosen && report && report.engines.own_voice?.state !== "ok") {
    const why = report.engines.own_voice?.state === "failed" ? `the last check could not copy a voice (${report.engines.own_voice.detail ?? "no reason given"})` : "the HF_TOKEN secret is not set in GitHub";
    return { id: "voice_choice", label: "Chosen voices", state: "attention", detail: `${base} “My own voice” cannot be used yet: ${why}. Until it can, the built-in voice reads instead.`, fix: "Setup checklist, B7: accept the terms on the kyutai/pocket-tts page, create a Read token, and add it to GitHub as the secret HF_TOKEN. Then press “Check the voice engines” here.", href: "/settings#voice" };
  }
  if (failing.length > 0) {
    const names = failing.map((voice) => `${voice.label}: ${report?.engines[engineFor(voice)]?.detail ?? "no reason given"}`).join("; ");
    return { id: "voice_choice", label: "Chosen voices", state: "attention", detail: `${base} At the last check the engine behind a chosen voice could not record (${names}). Posts are still voiced: the built-in standard voice takes over.`, fix: "Press “Check the voice engines” to try again, or choose another voice in Settings → Voice.", href: "/settings#voice" };
  }
  return { id: "voice_choice", label: "Chosen voices", state: "ok", detail: base, href: "/settings#voice" };
}

// Whether each voice engine on the worker can record, from its last check.
export function voiceEnginesCheck(report: VoiceReport | null, now: Date): VoiceCheck {
  if (!report) {
    return { id: "voice_engines", label: "Voice engines on the worker", state: "off", detail: "The voice engines have not been checked from this page yet. They are installed by the worker only when a post needs them, and nothing has to be set up by you for the built-in voices.", fix: "Press “Check the voice engines” above. It takes about five minutes; then press “Check again”." };
  }
  const core: EngineKey[] = ["kokoro_en", "kokoro_hi", "pocket", "indus", "piper_en", "piper_hi"];
  const line = (key: EngineKey) => {
    const result = report.engines[key];
    return `${ENGINE_LABEL[key]}: ${!result ? "not checked" : result.state === "ok" ? "records" : `could not record${result.detail ? ` (${result.detail})` : ""}`}`;
  };
  const detail = `Checked ${agoText(report.at, now)}. ${core.map(line).join("; ")}.`;
  const failed = core.filter((key) => report.engines[key]?.state === "failed");
  const builtInDown = report.engines.kokoro_en?.state === "failed" && report.engines.piper_en?.state === "failed";
  if (builtInDown) return { id: "voice_engines", label: "Voice engines on the worker", state: "problem", detail, fix: "Neither the built-in voice nor its safety net could record. GitHub → Actions → video-renderer → open the latest run and read the “Set up the built-in voice” step." };
  if (failed.length > 0) return { id: "voice_engines", label: "Voice engines on the worker", state: "attention", detail: `${detail} Posts are still voiced: when one engine cannot record, the next takes over.`, fix: "Press “Check the voice engines” to try again. If the same engine fails twice, open the run in GitHub → Actions → video-renderer and read that engine's setup step." };
  return { id: "voice_engines", label: "Voice engines on the worker", state: "ok", detail };
}

// The optional setup for the owner's own voice.
export function ownVoiceCheck(choices: Choices, report: VoiceReport | null): VoiceCheck {
  const state = report?.engines.own_voice?.state;
  const chosen = builtInVoice(choices.builtInVoice, "English").spec === OWN_VOICE_SPEC;
  if (state === "ok") {
    return { id: "own_voice", label: "Your own voice (optional)", state: "ok", detail: `The worker can copy a voice from a recording${chosen ? ", and “My own voice” is chosen for English posts" : ". To use it: Settings → Voice → “My own voice”, with a recording of you speaking"}.`, href: "/settings#voice" };
  }
  if (state === "failed") {
    return { id: "own_voice", label: "Your own voice (optional)", state: chosen ? "attention" : "off", detail: `The HF_TOKEN secret is set, but copying a voice failed at the last check: ${report?.engines.own_voice?.detail ?? "no reason given"}.`, fix: "Sign in to huggingface.co with the account the token belongs to, open the kyutai/pocket-tts page and accept its terms, then press “Check the voice engines”.", href: "/settings#voice" };
  }
  return {
    id: "own_voice",
    label: "Your own voice (optional)",
    state: "off",
    detail: "Not set up. Every other voice works without it. To have posts read in a copy of your own voice, one free account and one secret are needed.",
    fix: "Setup checklist, B7: create a free Hugging Face account, accept the terms on the kyutai/pocket-tts page, create a Read token, add it to GitHub as the secret HF_TOKEN, then upload a 15 to 30 second recording of you speaking and choose “My own voice” in Settings → Voice.",
    href: "/settings#voice",
  };
}

// Every voice key, for the settings page and tests.
export const VOICE_KEYS = BUILT_IN_VOICES.map((voice) => voice.key);
