// In Hindi a speaker's own verbs show whether a man or a woman is talking:
// a man says "मैं दिखाऊँगा", a woman "मैं दिखाऊँगी". A script read by a female
// voice with a man's verbs sounds wrong at once, so the words are matched to
// the voice that will read them. Only forms that can belong to nobody but the
// speaker ("I will ...", "I am ...-ing", "I do ...") are touched: everything
// said about other people or things is left exactly as written. Pure.

export type NarratorGender = "male" | "female";

// A Devanagari letter or sign: used to find where a word ends, since the
// usual word-boundary test only knows Latin letters. The full stops (। and ॥)
// sit in the same block and are left out.
const DEV = "\\u0900-\\u0963\\u0966-\\u097F";
const END = `(?![${DEV}])`;
const START = `(?<![${DEV}])`;
const HOON = "(?:हूँ|हूं)";

// Nouns that end like a verb but are not one ("मैं एक नेता हूँ").
const MALE_NOUNS = new Set(["नेता", "पिता", "अभिनेता", "विजेता", "निर्माता", "वक्ता", "श्रोता", "देवता", "उपभोक्ता", "विक्रेता", "दाता", "ज्ञाता", "कर्ता", "निर्देशक", "प्रणेता", "मूँगा", "मूंगा"]);
const FEMALE_NOUNS = new Set(["गुजराती", "युवती", "धरती", "भारती", "आरती", "पार्वती", "सरस्वती", "श्रीमती", "अदिति", "बस्ती", "दोस्ती", "मस्ती"]);

// "... हूँ" endings that change with the speaker: [as a man says it, as a woman says it].
const STATES: [string, string][] = [
  ["रहा", "रही"],
  ["चुका", "चुकी"],
  ["गया", "गई"],
  ["आया", "आई"],
  ["लाया", "लाई"],
  ["वाला", "वाली"],
  ["बैठा", "बैठी"],
  ["खड़ा", "खड़ी"],
  ["पहुँचा", "पहुँची"],
  ["पहुंचा", "पहुंची"],
  ["लगा", "लगी"],
  ["सका", "सकी"],
];

function devanagari(text: string, to: NarratorGender): string {
  const female = to === "female";
  let out = text;

  // "I will ...": करूँगा / करूँगी, दिखाऊँगा / दिखाऊँगी, दूँगा / दूँगी.
  out = out.replace(new RegExp(`([${DEV}]*(?:ऊ|ू)[ँं]?ग)(${female ? "ा" : "ी"})${END}`, "g"), (whole, stem: string) => {
    if (MALE_NOUNS.has(whole) || FEMALE_NOUNS.has(whole)) return whole;
    return `${stem}${female ? "ी" : "ा"}`;
  });

  // "I do ...": करता हूँ / करती हूँ. The word before हूँ must be a verb, not a
  // noun that happens to end the same way.
  out = out.replace(new RegExp(`([${DEV}]+)(${female ? "ता" : "ती"})(\\s+(?:नहीं\\s+)?${HOON})${END}`, "g"), (whole, stem: string, _ending: string, rest: string) => {
    const word = `${stem}${female ? "ता" : "ती"}`;
    if (MALE_NOUNS.has(word) || FEMALE_NOUNS.has(word)) return whole;
    return `${stem}${female ? "ती" : "ता"}${rest}`;
  });

  // "I will keep ...-ing": करता रहूँगा / करती रहूँगी (the second word is already matched above).
  out = out.replace(new RegExp(`([${DEV}]+)(${female ? "ता" : "ती"})(\\s+रह(?:ू|ूँ|ूं)ग${female ? "ी" : "ा"})${END}`, "g"), (_whole, stem: string, _ending: string, rest: string) => `${stem}${female ? "ती" : "ता"}${rest}`);

  // "I am ...-ing", "I have ...": रहा हूँ / रही हूँ, गया हूँ / गई हूँ. Whole words only.
  for (const [man, woman] of STATES) {
    const [from, into] = female ? [man, woman] : [woman, man];
    out = out.replace(new RegExp(`${START}${from}(\\s+(?:नहीं\\s+)?${HOON})${END}`, "g"), (_whole, rest: string) => `${into}${rest}`);
  }
  return out;
}

// English words that end like the Hindi "I will" form written in Latin letters.
const NOT_HINDI = new Set(["beluga", "ruga", "tunga", "punga", "bunga", "kahlua"]);

// Hindi written in Latin letters ("main dikhaunga"), as Hinglish posts are.
function latin(text: string, to: NarratorGender): string {
  const female = to === "female";
  let out = text.replace(new RegExp(`\\b([a-z]+?(?:oo|u)n?g)${female ? "a" : "i"}\\b`, "gi"), (whole, stem: string) => {
    if (NOT_HINDI.has(whole.toLowerCase()) || stem.length < 3) return whole;
    return `${stem}${female ? "i" : "a"}`;
  });
  const hoon = "(?:\\s+(?:nahin?\\s+)?h(?:oon|oo|un|u))";
  out = out.replace(new RegExp(`\\b([a-z]{2,}t)${female ? "a" : "i"}(${hoon})\\b`, "gi"), (_whole, stem: string, rest: string) => `${stem}${female ? "i" : "a"}${rest}`);
  out = out.replace(new RegExp(`\\b(rah)${female ? "a" : "i"}(${hoon})\\b`, "gi"), (_whole, stem: string, rest: string) => `${stem}${female ? "i" : "a"}${rest}`);
  return out;
}

// Whether a post in this language can carry Hindi verbs at all.
export const hasHindiVerbs = (language: string | null | undefined, text = ""): boolean => /hindi|hinglish/i.test(language ?? "") || /[ऀ-ॿ]/.test(text);

// The script with the speaker's own verbs matched to the voice that reads it.
// English text is returned untouched.
export function agreeWithNarrator(text: string, gender: NarratorGender | null | undefined, language?: string | null): string {
  if (!text || (gender !== "male" && gender !== "female")) return text;
  if (!hasHindiVerbs(language, text)) return text;
  let out = devanagari(text, gender);
  // Latin-letter Hindi only where the post says it is Hindi or Hinglish, so an
  // English post is never altered.
  if (/hindi|hinglish/i.test(language ?? "")) out = latin(out, gender);
  return out;
}

// A line for the writer, so the words are right from the start. Empty for
// languages where verbs do not change with the speaker.
export function narratorNote(gender: NarratorGender | null | undefined, language: string | null | undefined): string {
  if ((gender !== "male" && gender !== "female") || !/hindi|hinglish/i.test(language ?? "")) return "";
  return gender === "female"
    ? "Narrator: a woman reads this aloud. Every verb about herself takes the feminine form (करूँगी, दिखाऊँगी, बताती हूँ, कर रही हूँ; in Latin letters: karungi, dikhaungi, batati hoon), never the masculine (करूँगा, दिखाऊँगा, बताता हूँ)."
    : "Narrator: a man reads this aloud. Every verb about himself takes the masculine form (करूँगा, दिखाऊँगा, बताता हूँ, कर रहा हूँ; in Latin letters: karunga, dikhaunga, batata hoon), never the feminine (करूँगी, दिखाऊँगी, बताती हूँ).";
}
