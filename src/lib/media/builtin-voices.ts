// The voices the built-in engine (Kokoro, open-source) can record with. The
// owner picks one for English and one for Hindi in Settings; the worker
// records every voiceover with the choice. Pure, so it can be used on a page,
// on the server and in the worker.
//
// There is no voice trained on Indian English in this engine. The "Indian"
// options are its Hindi speakers reading English with British pronunciation,
// which keeps an Indian character; the "blend" options mix such a voice with
// a British one for clearer consonants. `spec` is a voice name, or a blend
// written as "name:share+name:share".

import { agreeWithNarrator } from "./hindi-gender";

export type VoiceLanguage = "English" | "Hindi";

export type BuiltInVoice = {
  key: string;
  label: string;
  note: string;
  language: VoiceLanguage;
  // What the voice script is given.
  spec: string;
  // How the words are pronounced: American, British or Hindi.
  lang: "en-us" | "en-gb" | "hi";
  // Length of the sample recording, in seconds (0 when there is none to play).
  seconds: number;
  // Whose voice it is. Hindi verbs change with the speaker, so a Hindi script
  // is matched to this before it is recorded. Null when it is not known (the
  // owner's own voice).
  gender: "male" | "female" | null;
};

// Which engine records a voice. "pocket:name" is the second engine (Pocket
// TTS, English only); "indus:name" is the Hindi and Hinglish voice built on
// the same engine (Indus Pocket TTS); anything else is the built-in engine
// (Kokoro). "clone:own" is the owner's cloned voice for presenter videos,
// recorded with the presenter's own engine (presenter-core.ts).
export type VoiceEngine = "kokoro" | "pocket" | "indus" | "edge" | "clone";
export const voiceEngine = (spec: string): VoiceEngine =>
  spec.startsWith("pocket:") ? "pocket" : spec.startsWith("indus:") ? "indus" : spec.startsWith("edge:") ? "edge" : spec.startsWith("clone:") ? "clone" : "kokoro";
// Both of these run on the same package, which the worker installs on demand.
// Microsoft voices need only a small package, installed with the built-in voice.
export const needsSecondEngine = (spec: string): boolean => voiceEngine(spec) === "pocket" || voiceEngine(spec) === "indus";

export const INDUS_VOICE_KEY = "indus_inaya";
export const INDUS_VOICE_SPEC = "indus:inaya";

// The owner's own voice, copied by the second engine from a recording they
// upload. It needs the full Pocket TTS model (see the setup checklist).
export const OWN_VOICE_KEY = "own_voice";
export const OWN_VOICE_SPEC = "pocket:own";

export const BUILT_IN_VOICES: BuiltInVoice[] = [
  // Microsoft "Read Aloud" voices: the most natural free voices, recorded on
  // the video worker through Microsoft's free online service (no account). It
  // can change or refuse at any time, so a post whose Microsoft voice cannot
  // be recorded is read by the built-in voice instead and never waits.
  { key: "ms_neerja", label: "Microsoft: Neerja (Indian English, female)", note: "Natural and warm. Microsoft Read Aloud; the built-in voice takes over if it cannot record.", language: "English", spec: "edge:en-IN-NeerjaNeural", lang: "en-gb", seconds: 16, gender: "female" },
  { key: "ms_prabhat", label: "Microsoft: Prabhat (Indian English, male)", note: "Natural and clear. Microsoft Read Aloud; the built-in voice takes over if it cannot record.", language: "English", spec: "edge:en-IN-PrabhatNeural", lang: "en-gb", seconds: 17, gender: "male" },
  { key: "ms_luna", label: "Microsoft: Luna (Singapore English, female)", note: "A Singaporean voice. Microsoft Read Aloud.", language: "English", spec: "edge:en-SG-LunaNeural", lang: "en-gb", seconds: 16, gender: "female" },
  { key: "ms_wayne", label: "Microsoft: Wayne (Singapore English, male)", note: "A Singaporean voice. Microsoft Read Aloud.", language: "English", spec: "edge:en-SG-WayneNeural", lang: "en-gb", seconds: 16, gender: "male" },
  { key: "ms_ava", label: "Microsoft: Ava (American English, female)", note: "Very natural, expressive. Microsoft Read Aloud.", language: "English", spec: "edge:en-US-AvaMultilingualNeural", lang: "en-us", seconds: 13, gender: "female" },
  { key: "ms_andrew", label: "Microsoft: Andrew (American English, male)", note: "Very natural, relaxed. Microsoft Read Aloud.", language: "English", spec: "edge:en-US-AndrewMultilingualNeural", lang: "en-us", seconds: 13, gender: "male" },
  { key: "ms_swara", label: "Microsoft: Swara (Hindi, female)", note: "Natural Hindi. Microsoft Read Aloud; the built-in Hindi voice takes over if it cannot record.", language: "Hindi", spec: "edge:hi-IN-SwaraNeural", lang: "hi", seconds: 20, gender: "female" },
  { key: "ms_madhur", label: "Microsoft: Madhur (Hindi, male)", note: "Natural Hindi. Microsoft Read Aloud; the built-in Hindi voice takes over if it cannot record.", language: "Hindi", spec: "edge:hi-IN-MadhurNeural", lang: "hi", seconds: 20, gender: "male" },
  { key: "indian_male", label: "Indian, male", note: "A Hindi speaker's voice reading English.", language: "English", spec: "hm_omega", lang: "en-gb", seconds: 7, gender: "male" },
  { key: "indian_male_2", label: "Indian, male (second voice)", note: "Another Hindi speaker's voice reading English.", language: "English", spec: "hm_psi", lang: "en-gb", seconds: 7, gender: "male" },
  { key: "indian_male_soft", label: "Indian and British blend, male", note: "The Indian male voice mixed with a British one, for crisper words.", language: "English", spec: "hm_omega:0.6+bm_george:0.4", lang: "en-gb", seconds: 7, gender: "male" },
  { key: "british_male", label: "British, male", note: "A calm British voice.", language: "English", spec: "bm_george", lang: "en-gb", seconds: 7, gender: "male" },
  { key: "american_male", label: "American, male", note: "A clear American voice.", language: "English", spec: "am_michael", lang: "en-us", seconds: 7, gender: "male" },
  { key: "indian_female", label: "Indian, female", note: "A Hindi speaker's voice reading English.", language: "English", spec: "hf_alpha", lang: "en-gb", seconds: 6, gender: "female" },
  { key: "indian_female_2", label: "Indian, female (second voice)", note: "Another Hindi speaker's voice reading English.", language: "English", spec: "hf_beta", lang: "en-gb", seconds: 6, gender: "female" },
  { key: "indian_female_soft", label: "Indian and British blend, female", note: "The Indian female voice mixed with a British one, for crisper words.", language: "English", spec: "hf_alpha:0.6+bf_emma:0.4", lang: "en-gb", seconds: 6, gender: "female" },
  { key: "british_female", label: "British, female", note: "A clear British voice.", language: "English", spec: "bf_emma", lang: "en-gb", seconds: 5, gender: "female" },
  { key: "american_female", label: "American, female", note: "The engine's most polished voice.", language: "English", spec: "af_heart", lang: "en-us", seconds: 6, gender: "female" },
  // The second engine's voices. Their accents are not stated by its makers;
  // "lower" and "higher" are from measuring each sample's pitch.
  { key: "pocket_george", label: "Second engine: George", note: "Lower-pitched. Pocket TTS.", language: "English", spec: "pocket:george", lang: "en-us", seconds: 5, gender: "male" },
  { key: "pocket_paul", label: "Second engine: Paul", note: "Lower-pitched. Pocket TTS.", language: "English", spec: "pocket:paul", lang: "en-us", seconds: 6, gender: "male" },
  { key: "pocket_michael", label: "Second engine: Michael", note: "Deep. Pocket TTS.", language: "English", spec: "pocket:michael", lang: "en-us", seconds: 6, gender: "male" },
  { key: "pocket_peter_yearsley", label: "Second engine: Peter", note: "Lower-pitched. Pocket TTS.", language: "English", spec: "pocket:peter_yearsley", lang: "en-us", seconds: 6, gender: "male" },
  { key: "pocket_marius", label: "Second engine: Marius", note: "Lower-pitched. Pocket TTS.", language: "English", spec: "pocket:marius", lang: "en-us", seconds: 6, gender: "male" },
  { key: "pocket_charles", label: "Second engine: Charles", note: "Very deep. Pocket TTS.", language: "English", spec: "pocket:charles", lang: "en-us", seconds: 6, gender: "male" },
  { key: "pocket_anna", label: "Second engine: Anna", note: "Higher-pitched. Pocket TTS.", language: "English", spec: "pocket:anna", lang: "en-us", seconds: 6, gender: "female" },
  { key: "pocket_jane", label: "Second engine: Jane", note: "Higher-pitched. Pocket TTS.", language: "English", spec: "pocket:jane", lang: "en-us", seconds: 6, gender: "female" },
  { key: "pocket_mary", label: "Second engine: Mary", note: "Higher-pitched. Pocket TTS.", language: "English", spec: "pocket:mary", lang: "en-us", seconds: 6, gender: "female" },
  { key: OWN_VOICE_KEY, label: "My own voice", note: "Copied from a recording of you speaking. Needs the one-time setup described below.", language: "English", spec: OWN_VOICE_SPEC, lang: "en-us", seconds: 0, gender: null },
  { key: "hindi_male", label: "Hindi, male", note: "For posts written in Hindi.", language: "Hindi", spec: "hm_omega", lang: "hi", seconds: 9, gender: "male" },
  { key: "hindi_male_2", label: "Hindi, male (second voice)", note: "For posts written in Hindi.", language: "Hindi", spec: "hm_psi", lang: "hi", seconds: 9, gender: "male" },
  { key: "hindi_female", label: "Hindi, female", note: "For posts written in Hindi.", language: "Hindi", spec: "hf_alpha", lang: "hi", seconds: 8, gender: "female" },
  { key: "hindi_female_2", label: "Hindi, female (second voice)", note: "For posts written in Hindi.", language: "Hindi", spec: "hf_beta", lang: "hi", seconds: 7, gender: "female" },
  // Indus Pocket TTS: one voice, trained on everyday spoken Hindi with English
  // words mixed in. Weights CC-BY-4.0, Indus Labs, derived from Kyutai's Pocket TTS.
  { key: INDUS_VOICE_KEY, label: "Hindi and Hinglish, female (Inaya)", note: "Trained on everyday spoken Hindi with English words mixed in. Indus Pocket TTS by Indus Labs.", language: "Hindi", spec: INDUS_VOICE_SPEC, lang: "hi", seconds: 7, gender: "female" },
];

// Used until the owner chooses: a male voice, Indian for English.
// The owner's choice (25 Nov 2026): Microsoft's Neerja for English and Swara for Hindi.
export const DEFAULT_BUILT_IN_VOICE: Record<VoiceLanguage, string> = { English: "ms_neerja", Hindi: "ms_swara" };

// The engine's most dependable voice for each language. If the chosen voice
// cannot be recorded for any reason, the worker records with this one rather
// than leaving the post without a voice.
export const STANDARD_VOICE: Record<VoiceLanguage, { spec: string; lang: BuiltInVoice["lang"] }> = {
  English: { spec: "af_heart", lang: "en-us" },
  Hindi: { spec: "hf_alpha", lang: "hi" },
};

export const voiceLanguage = (language: string | null | undefined): VoiceLanguage => (/hindi|[ऀ-ॿ]/i.test(language ?? "") ? "Hindi" : "English");

export const voicesFor = (language: VoiceLanguage): BuiltInVoice[] => BUILT_IN_VOICES.filter((v) => v.language === language);

export const isBuiltInVoice = (key: unknown, language: VoiceLanguage): key is string => typeof key === "string" && BUILT_IN_VOICES.some((v) => v.key === key && v.language === language);

// The voice to record a post in: the owner's choice for the post's language,
// or the default when none has been made (or the choice no longer exists).
export function builtInVoice(choice: string | null | undefined, language: string | null | undefined): BuiltInVoice {
  const lang = voiceLanguage(language);
  const key = isBuiltInVoice(choice, lang) ? choice : DEFAULT_BUILT_IN_VOICE[lang];
  return BUILT_IN_VOICES.find((v) => v.key === key && v.language === lang) as BuiltInVoice;
}

export const voiceSampleUrl = (key: string): string => `/music/voices/${key}.mp3`;

// What each sample recording says. The Hindi sentence is matched to the voice
// that reads it, exactly as every Hindi script is before it is recorded: a
// woman says "दिखाऊँगी", a man "दिखाऊँगा".
const SAMPLE_TEXT = {
  English: "Hello, and welcome. Today I will show you one small automation that saves you an hour every week.",
  Hindi: "नमस्ते, आपका स्वागत है। आज मैं आपको एक छोटा सा तरीका दिखाऊँगा, जो हर हफ़्ते आपका एक घंटा बचाता है।",
  // The Hindi and Hinglish voice is heard with English words mixed in, which is what it is for.
  Hinglish: "नमस्ते, आपका स्वागत है। आज मैं आपको एक simple automation दिखाऊँगा, जो हर हफ़्ते आपका एक घंटा बचाता है।",
};
export const voiceSampleText = (voice: BuiltInVoice): string => agreeWithNarrator(voiceEngine(voice.spec) === "indus" ? SAMPLE_TEXT.Hinglish : SAMPLE_TEXT[voice.language], voice.gender, "Hindi");

// A safe voice description for the script's command line.
export const isVoiceSpec = (spec: string): boolean =>
  /^(pocket|indus|clone):[a-z][a-z_]{1,30}$/.test(spec) ||
  /^edge:[a-z]{2}-[A-Z]{2}-[A-Za-z]{2,40}Neural$/.test(spec) || /^[a-z]{2}_[a-z0-9]+(:(0?\.\d+|1(\.0+)?))?(\+[a-z]{2}_[a-z0-9]+(:(0?\.\d+|1(\.0+)?))?)*$/.test(spec);

// How fast the voice reads, kept within what still sounds natural.
export const voiceSpeed = (rate: unknown): number => {
  const n = Number(rate);
  return Number.isFinite(n) && n > 0 ? Math.min(1.2, Math.max(0.85, Math.round(n * 100) / 100)) : 1;
};

// Whose voice will read a post in this language, given the owner's choices.
export function narratorGender(choices: { builtInVoice?: string | null; builtInVoiceHindi?: string | null }, language: string | null | undefined): "male" | "female" | null {
  const hindi = voiceLanguage(language) === "Hindi";
  return builtInVoice(hindi ? choices.builtInVoiceHindi : choices.builtInVoice, language).gender;
}
