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
  // Length of the sample recording, in seconds.
  seconds: number;
};

export const BUILT_IN_VOICES: BuiltInVoice[] = [
  { key: "indian_male", label: "Indian, male", note: "A Hindi speaker's voice reading English.", language: "English", spec: "hm_omega", lang: "en-gb", seconds: 7 },
  { key: "indian_male_2", label: "Indian, male (second voice)", note: "Another Hindi speaker's voice reading English.", language: "English", spec: "hm_psi", lang: "en-gb", seconds: 7 },
  { key: "indian_male_soft", label: "Indian and British blend, male", note: "The Indian male voice mixed with a British one, for crisper words.", language: "English", spec: "hm_omega:0.6+bm_george:0.4", lang: "en-gb", seconds: 7 },
  { key: "british_male", label: "British, male", note: "A calm British voice.", language: "English", spec: "bm_george", lang: "en-gb", seconds: 7 },
  { key: "american_male", label: "American, male", note: "A clear American voice.", language: "English", spec: "am_michael", lang: "en-us", seconds: 7 },
  { key: "indian_female", label: "Indian, female", note: "A Hindi speaker's voice reading English.", language: "English", spec: "hf_alpha", lang: "en-gb", seconds: 6 },
  { key: "indian_female_2", label: "Indian, female (second voice)", note: "Another Hindi speaker's voice reading English.", language: "English", spec: "hf_beta", lang: "en-gb", seconds: 6 },
  { key: "indian_female_soft", label: "Indian and British blend, female", note: "The Indian female voice mixed with a British one, for crisper words.", language: "English", spec: "hf_alpha:0.6+bf_emma:0.4", lang: "en-gb", seconds: 6 },
  { key: "british_female", label: "British, female", note: "A clear British voice.", language: "English", spec: "bf_emma", lang: "en-gb", seconds: 5 },
  { key: "american_female", label: "American, female", note: "The engine's most polished voice.", language: "English", spec: "af_heart", lang: "en-us", seconds: 6 },
  { key: "hindi_male", label: "Hindi, male", note: "For posts written in Hindi.", language: "Hindi", spec: "hm_omega", lang: "hi", seconds: 9 },
  { key: "hindi_male_2", label: "Hindi, male (second voice)", note: "For posts written in Hindi.", language: "Hindi", spec: "hm_psi", lang: "hi", seconds: 9 },
  { key: "hindi_female", label: "Hindi, female", note: "For posts written in Hindi.", language: "Hindi", spec: "hf_alpha", lang: "hi", seconds: 8 },
  { key: "hindi_female_2", label: "Hindi, female (second voice)", note: "For posts written in Hindi.", language: "Hindi", spec: "hf_beta", lang: "hi", seconds: 7 },
];

// Used until the owner chooses: a male voice, Indian for English.
export const DEFAULT_BUILT_IN_VOICE: Record<VoiceLanguage, string> = { English: "indian_male", Hindi: "hindi_male" };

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

// A safe voice description for the script's command line.
export const isVoiceSpec = (spec: string): boolean => /^[a-z]{2}_[a-z0-9]+(:(0?\.\d+|1(\.0+)?))?(\+[a-z]{2}_[a-z0-9]+(:(0?\.\d+|1(\.0+)?))?)*$/.test(spec);

// How fast the voice reads, kept within what still sounds natural.
export const voiceSpeed = (rate: unknown): number => {
  const n = Number(rate);
  return Number.isFinite(n) && n > 0 ? Math.min(1.2, Math.max(0.85, Math.round(n * 100) / 100)) : 1;
};
