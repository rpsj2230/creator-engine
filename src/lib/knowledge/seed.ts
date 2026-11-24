// Personal knowledge the system can fill in by itself: only what the owner
// has already told it, in the Brand Kit, the pillars, the settings, or in
// plain words while setting the system up. Each item says where it came from
// and waits for the owner's confirmation; until confirmed, no agent sees it.
// Real experiences and stories are never written here: only the owner knows
// them, so the page offers prompts for those instead. Pure.

export type KnowledgeKind = "experience" | "opinion" | "story" | "fact" | "preference" | "boundary";
export type SeedEntry = { key: string; kind: KnowledgeKind; title: string; body: string };

export type SeedFacts = {
  brandName: string;
  tagline: string;
  handle: string;
  mission: string;
  audience: string;
  pillars: string[];
  languages: string[];
  timezone: string;
  toneWords: string[];
  preferredWords: string[];
  avoidWords: string[];
  disclaimer: string;
  signOff: string;
  voiceEnglish: string;
  voiceHindi: string;
  channels: string[];
};

const LANGUAGE: Record<string, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil", te: "Telugu", mr: "Marathi", bn: "Bengali" };
const languageName = (code: string) => LANGUAGE[code.toLowerCase()] ?? code;
const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const clean = (text: string) => text.replace(/\s+/g, " ").trim();

export const SEED_TAG = "seed";
export const seedTag = (key: string) => `${SEED_TAG}:${key}`;

export function knowledgeSeed(f: SeedFacts): SeedEntry[] {
  const out: SeedEntry[] = [];
  const add = (key: string, kind: KnowledgeKind, title: string, body: string, source: string) => {
    const text = clean(body);
    if (text.length >= 10) out.push({ key, kind, title, body: `${text}\n\nFrom: ${source}.` });
  };

  // ---- from the Brand Kit and the pillars
  add("mission", "fact", "What my channel is for", f.mission, "your Brand Kit (mission)");
  add("audience", "fact", "Who I make content for", f.audience, "your Brand Kit (audience)");
  if (f.brandName) add("identity", "fact", "My brand, line and handle", `${f.brandName}${f.tagline ? `: "${f.tagline}"` : ""}${f.handle ? `. Handle ${f.handle}` : ""}.`, "your Brand Kit");
  if (f.pillars.length) add("topics", "fact", "What I post about", `My content pillars: ${list(f.pillars.slice(0, 12))}.`, "your content pillars");
  if (f.toneWords.length) add("tone", "preference", "How I sound", `My tone is ${list(f.toneWords)}.`, "your Brand Kit (tone)");
  if (f.preferredWords.length || f.avoidWords.length) {
    add(
      "words",
      "preference",
      "Words I use and avoid",
      `${f.preferredWords.length ? `Words and phrases I like to use: ${list(f.preferredWords)}. ` : ""}${f.avoidWords.length ? `Never use: ${list(f.avoidWords)}.` : ""}`,
      "your Brand Kit (words)",
    );
  }
  if (f.signOff) add("signoff", "preference", "How I sign off", `I end my captions with: ${f.signOff}`, "your Brand Kit (sign-off)");
  if (f.disclaimer) add("advice", "boundary", "No financial, legal or immigration advice", `My content shares experience and information, not professional advice. My note to readers: ${f.disclaimer}`, "your Brand Kit (note to readers)");

  // ---- from the settings
  const languages = [...new Set(f.languages.map(languageName))];
  add(
    "languages",
    "preference",
    "My languages",
    `I post in ${languages.length ? list(languages) : "English"}, English first and Hindi second; most of my audience is in India.`,
    "your brand's languages, and your instruction that English is the main language, Hindi the second, for an audience in India",
  );
  if (f.voiceEnglish || f.voiceHindi) {
    add(
      "voice",
      "preference",
      "The narrator of my videos",
      `My videos are narrated in ${[f.voiceEnglish && `English by ${f.voiceEnglish}`, f.voiceHindi && `Hindi by ${f.voiceHindi}`].filter(Boolean).join(", and in ")}. The narrator speaks as a woman: in Hindi the first-person verbs are feminine (दिखाऊँगी, not दिखाऊँगा).`,
      "Settings → Voice, and your correction of the Hindi verb forms",
    );
  }
  if (f.timezone) add("timezone", "preference", "When my audience is online", `My posting times follow ${f.timezone} for an audience mainly in India.`, "your posting schedule");
  if (f.channels.length) add("channels", "fact", "Where I publish", `My posts go out on ${list(f.channels)}.`, "the channels connected on the Channels page");

  // ---- from what the owner said while setting the system up
  add("individual", "fact", "I run this as an individual", "I run my channel as an individual creator, not as a registered business.", "what you said while connecting Facebook (\"I am just a personal user\")");
  add("free-tools", "fact", "I build with free tools", "My content studio runs on free AI models and free tools, with no paid subscriptions: when one model fails or runs out, the next free one takes over.", "your instruction that the system must cost $0 and use free AI models with fall-back");
  add(
    "ai-studio",
    "experience",
    "I set up my own AI content studio",
    "I set up an AI system that researches topics, writes and reviews scripts, records voiceovers, builds videos and slide sets, and publishes them to my channels. I read and approve every post before it goes out; nothing is published without my approval.",
    "the system you asked to be built (The NRI Techie Creator Engine), and its rule that every post needs your approval",
  );
  add(
    "automation-view",
    "opinion",
    "Automate the repetitive work, keep the judgment",
    "I want automation to take the manual, repetitive work off my hands, while I keep the final decision on what goes out under my name.",
    "your instruction that you should only approve, with no manual work",
  );
  add("quality", "preference", "Quality before quantity", "Every post must be good enough to stand behind: I would rather post less than post something weaker. Quality should go up over time, never down.", "your instruction that quality must improve, not decrease");
  return out;
}

// Prompts for what only the owner can write: real experiences, stories and
// opinions. They fill in the form; nothing is saved until the owner writes it.
export const KNOWLEDGE_PROMPTS: { kind: KnowledgeKind; title: string; prompt: string }[] = [
  { kind: "story", title: "Why I moved abroad", prompt: "When did you move, from where to where, and what made you decide? One moment you remember from the first weeks." },
  { kind: "experience", title: "My first months in Singapore", prompt: "What surprised you most: work, housing, food, people, rules? What would you tell someone arriving next month?" },
  { kind: "fact", title: "My work background", prompt: "Your field and the kind of work you do, only as much as you are happy to say in public (no employer names unless you want them used)." },
  { kind: "experience", title: "How I use AI at work", prompt: "Which tools, for which tasks, and roughly how much time they save you each week. One task that AI does badly for you." },
  { kind: "opinion", title: "An AI tool that disappointed me", prompt: "Which one, what you expected, what happened, and what you use instead." },
  { kind: "experience", title: "A money lesson from living abroad", prompt: "Remittances, savings, rent, taxes or a mistake you made, and what you do differently now. (Experience only, not advice.)" },
  { kind: "story", title: "What I miss about India", prompt: "Food, festivals, family, small daily things. A recent moment when you felt it." },
  { kind: "opinion", title: "Singapore or India for a career", prompt: "What each is better for, in your own experience, and for whom." },
  { kind: "opinion", title: "Advice I'd give my younger self before moving", prompt: "Three things you wish you had known." },
  { kind: "boundary", title: "Topics I will not talk about", prompt: "Subjects, people or details that must never appear in your content (for example your family's names, your employer, your exact address)." },
];
