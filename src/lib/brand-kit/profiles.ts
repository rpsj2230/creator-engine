// The words every channel asks for when a profile is set up: a description
// for YouTube, a bio for Instagram, an intro for Facebook, a bio for X, a
// headline and an "about" for LinkedIn, and the keywords YouTube uses to
// understand a channel. They are written from the Brand Kit, each within the
// length its platform allows, so the brand says the same thing everywhere.
// Pure: the fields, their limits, the wording and the checks.

export type ProfileKey =
  | "youtube_description"
  | "youtube_keywords"
  | "instagram_bio"
  | "facebook_bio"
  | "facebook_about"
  | "x_bio"
  | "linkedin_headline"
  | "linkedin_about"
  | "short_bio";

export type ProfileField = {
  key: ProfileKey;
  channel: "YouTube" | "Instagram" | "Facebook" | "X (Twitter)" | "LinkedIn" | "Anywhere else";
  label: string;
  // The most characters the platform accepts.
  limit: number;
  rows: number;
  where: string;
  note: string;
};

export const PROFILE_FIELDS: ProfileField[] = [
  { key: "youtube_description", channel: "YouTube", label: "Channel description", limit: 1000, rows: 12, where: "YouTube Studio → Customisation → Basic info → Description.", note: "The first two lines show under your channel name, so they carry the promise. The rest is read by people deciding whether to subscribe, and by search." },
  { key: "youtube_keywords", channel: "YouTube", label: "Channel keywords", limit: 500, rows: 3, where: "YouTube Studio → Settings → Channel → Basic info → Keywords.", note: "Words people search for, separated by commas. They tell YouTube what the channel is about." },
  { key: "instagram_bio", channel: "Instagram", label: "Bio", limit: 150, rows: 4, where: "Instagram → your profile → Edit profile → Bio. Put your link in the Links field, not here.", note: "Three short lines read best: who it is for, what you post, what to do next." },
  { key: "facebook_bio", channel: "Facebook", label: "Page bio (intro)", limit: 101, rows: 2, where: "Your Facebook Page → About → Bio (or “Intro” on the Page itself).", note: "One line, shown at the top of the Page." },
  { key: "facebook_about", channel: "Facebook", label: "Page description", limit: 255, rows: 4, where: "Your Facebook Page → About → Contact and basic info → About / Description.", note: "Two or three sentences on what the Page is for." },
  { key: "x_bio", channel: "X (Twitter)", label: "Bio", limit: 160, rows: 3, where: "X → Profile → Edit profile → Bio. Your link goes in the Website field.", note: "One or two sentences. Topics as plain words work better than a row of hashtags." },
  { key: "linkedin_headline", channel: "LinkedIn", label: "Headline (or Page tagline)", limit: 120, rows: 2, where: "LinkedIn → your profile → the pencil beside your name → Headline. For a Page: Edit Page → Tagline.", note: "Shown beside your name on everything you post or comment on." },
  { key: "linkedin_about", channel: "LinkedIn", label: "About", limit: 2000, rows: 12, where: "LinkedIn → your profile → About → the pencil. For a Page: Edit Page → Description.", note: "The first three lines show before “see more”. Short paragraphs; say who it helps and how." },
  { key: "short_bio", channel: "Anywhere else", label: "One-line bio", limit: 80, rows: 2, where: "TikTok, Threads, WhatsApp Channels, a podcast directory, an email signature.", note: "The whole brand in one line, for anywhere that gives little room." },
];

export const profileField = (key: ProfileKey): ProfileField => PROFILE_FIELDS.find((f) => f.key === key) as ProfileField;
export const isProfileKey = (value: unknown): value is ProfileKey => PROFILE_FIELDS.some((f) => f.key === value);

export type ProfileTexts = Record<ProfileKey, string>;
export const EMPTY_PROFILES: ProfileTexts = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, ""])) as ProfileTexts;

// What the texts are written from.
export type ProfileFacts = {
  name: string;
  tagline: string;
  mission: string;
  audience: string;
  topics: string[];
  handle: string;
  hashtags: string[];
  // Other places the brand can be found: label and address.
  links: { label: string; url: string }[];
  contactEmail: string;
  signOff: string;
  copyright: string;
  disclaimer: string;
  // A short note such as "New videos every week".
  cadence: string;
};

// Characters as the platforms count them (an emoji is one, not two).
export const length = (text: string): number => [...text].length;

const tidy = (text: string): string => text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
const sentence = (text: string): string => {
  const t = text.trim().replace(/\s+/g, " ");
  return t && !/[.!?।]$/.test(t) ? `${t}.` : t;
};
const firstSentence = (text: string): string => sentence((text.trim().match(/^[^.!?।]+[.!?।]?/) ?? [""])[0]);

// Shortens a text to a limit without cutting a word or leaving a dangling
// joining word: whole lines are dropped first, then whole sentences, then words.
export function fitTo(text: string, limit: number): string {
  let out = tidy(text);
  if (length(out) <= limit) return out;
  const lines = out.split("\n");
  while (lines.length > 1 && length(lines.join("\n").trim()) > limit) lines.pop();
  out = lines.join("\n").trim();
  if (length(out) <= limit) return out;
  const sentences = out.match(/[^.!?।]+[.!?।]+(\s|$)|[^.!?।]+$/g) ?? [out];
  while (sentences.length > 1 && length(sentences.join("").trim()) > limit) sentences.pop();
  out = sentences.join("").trim();
  if (length(out) <= limit) return out;
  const words = out.split(/\s+/);
  let kept = "";
  for (const word of words) {
    if (length(`${kept} ${word}`.trim()) > limit - 1) break;
    kept = `${kept} ${word}`.trim();
  }
  kept = (kept || [...out].slice(0, limit - 1).join("")).replace(/[,;:–-]+$/, "").replace(/\s+(and|or|for|of|the|in|to|with|a|an|&)$/i, "");
  return /[.!?।]$/.test(kept) ? kept : `${kept}.`;
}

const list = (items: string[], max: number): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items.map((value) => value.trim()).filter(Boolean)) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.slice(0, max);
};

const JOINERS = new Set(["and", "or", "for", "of", "the", "in", "to", "with", "a", "an"]);
const wordsOf = (topic: string): string[] => topic.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((word) => word && !JOINERS.has(word));

// Topics that say different things: one whose words all appear in another
// ("AI agents" beside "AI, agents and automation") adds nothing and is left out.
export function distinctTopics(topics: string[], max = 4): string[] {
  const kept: string[] = [];
  for (const topic of list(topics, 20)) {
    const words = wordsOf(topic);
    if (words.length === 0) continue;
    const overlaps = kept.some((other) => {
      const theirs = wordsOf(other);
      return words.every((word) => theirs.includes(word)) || theirs.every((word) => words.includes(word));
    });
    if (!overlaps) kept.push(topic);
    if (kept.length >= max) break;
  }
  return kept;
}

// A hashtag as the words it is made of: "AIForEveryone" becomes "AI For Everyone".
export const hashtagWords = (tag: string): string => tag.replace(/^#/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();

// "For Working professionals" reads wrongly: after "For" the first word is
// lower-cased, unless it is a name or an abbreviation.
const afterFor = (text: string): string => {
  const t = text.trim().replace(/^for\s+/i, "");
  return /^[A-Z][a-z]/.test(t) && !/^(Indian|Indians|India|NRI|NRIs|Singapore|English|Hindi|I)\b/.test(t) ? `${t[0].toLowerCase()}${t.slice(1)}` : t;
};

// The texts written straight from the Brand Kit, with no AI: always
// available, always true to what the kit says, always within the limits.
export function templateProfiles(facts: ProfileFacts): ProfileTexts {
  const name = facts.name.trim() || "This channel";
  const topics = distinctTopics(facts.topics, 4);
  const promise = sentence(facts.tagline) || firstSentence(facts.mission) || `${name}.`;
  const mission = sentence(facts.mission);
  const who = facts.audience.trim() ? sentence(`For ${afterFor(facts.audience)}`) : "";
  const cadence = sentence(facts.cadence);
  const handle = facts.handle.trim();
  const links = facts.links.filter((l) => l.url.trim()).slice(0, 6);
  const about = mission && mission !== promise ? mission : "";

  const youtube = [
    promise,
    [about, who].filter(Boolean).join(" "),
    topics.length > 0 ? `On this channel:\n${topics.map((t) => `• ${t}`).join("\n")}` : "",
    [cadence, "Subscribe so you do not miss the next one."].filter(Boolean).join(" "),
    links.length > 0 ? `Find ${name} elsewhere:\n${links.map((l) => `${l.label}: ${l.url}`).join("\n")}` : "",
    facts.contactEmail ? `Business enquiries: ${facts.contactEmail}` : "",
    [facts.disclaimer.trim(), facts.copyright.trim()].filter(Boolean).join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");

  // Search phrases: the name, each topic and its parts, and the brand's hashtags as words.
  const keywords = list([name, ...topics.flatMap((t) => t.split(/,| and /i)), ...topics.filter((t) => !t.includes(",")), ...facts.hashtags.map(hashtagWords)], 30).filter((k) => k.length > 1);

  // Topics side by side. Each may contain "and" or a comma itself, so they are
  // set apart with a mark rather than joined into one sentence.
  const short = topics.slice(0, 3).join(" · ");
  const next = handle ? `Follow ${handle} for more.` : "Follow for more.";

  const linkedinAbout = [
    promise,
    [about, who].filter(Boolean).join(" "),
    topics.length > 0 ? `What I share:\n${topics.map((t) => `• ${t}`).join("\n")}` : "",
    cadence,
    facts.contactEmail ? `To work together: ${facts.contactEmail}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const texts: ProfileTexts = {
    youtube_description: youtube,
    youtube_keywords: keywords.join(", "),
    instagram_bio: [promise, short, next].filter(Boolean).join("\n"),
    facebook_bio: promise,
    facebook_about: [promise, about || who, short ? `Topics: ${short}.` : ""].filter(Boolean).join(" "),
    x_bio: [promise, short].filter(Boolean).join(" "),
    linkedin_headline: [name, promise.replace(/[.!?]$/, "")].filter(Boolean).join(" | "),
    linkedin_about: linkedinAbout,
    short_bio: promise,
  };
  return fitProfiles(texts);
}

// Every text brought within its platform's limit.
export function fitProfiles(texts: ProfileTexts): ProfileTexts {
  const out = { ...texts };
  for (const field of PROFILE_FIELDS) {
    out[field.key] = field.key === "youtube_keywords" ? fitKeywords(texts[field.key] ?? "", field.limit) : fitTo(texts[field.key] ?? "", field.limit);
  }
  return out;
}

// Keywords are a list: whole keywords are dropped from the end, never cut.
export function fitKeywords(text: string, limit: number): string {
  const words = list(text.split(/[,\n]/), 60);
  while (words.length > 0 && length(words.join(", ")) > limit) words.pop();
  return words.join(", ");
}

// What is stored. Anything unexpected is dropped, and every text is kept
// within its limit.
export function parseProfiles(raw: unknown): ProfileTexts {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const texts = { ...EMPTY_PROFILES };
  for (const field of PROFILE_FIELDS) if (typeof r[field.key] === "string") texts[field.key] = r[field.key] as string;
  return fitProfiles(texts);
}

export const profilesEmpty = (texts: ProfileTexts): boolean => PROFILE_FIELDS.every((f) => !texts[f.key].trim());

// ------------------------------------------------------------------ a writer's draft
// What the brand's writer is asked, when the owner wants the texts drafted
// rather than assembled.
export function profilePrompt(facts: ProfileFacts, brandVoice = ""): string {
  const fields = PROFILE_FIELDS.map((f) => `- "${f.key}": ${f.channel} ${f.label.toLowerCase()}, at most ${f.limit} characters. ${f.note}`);
  return [
    `Write the profile texts for the social channels of ${facts.name}. They are read by people deciding whether to follow, so each must say plainly who the channel is for and what they get.`,
    "",
    "What is known about the brand (use only this; do not add anything):",
    `- Name: ${facts.name}`,
    facts.tagline ? `- Tagline: ${facts.tagline}` : "",
    facts.mission ? `- What it is for: ${facts.mission}` : "",
    facts.audience ? `- Who it speaks to: ${facts.audience}` : "",
    facts.topics.length ? `- Topics: ${facts.topics.join("; ")}` : "",
    facts.handle ? `- Handle: ${facts.handle}` : "",
    facts.cadence ? `- How often it posts: ${facts.cadence}` : "",
    facts.links.length ? `- Where else it is: ${facts.links.map((l) => `${l.label} ${l.url}`).join("; ")}` : "",
    facts.contactEmail ? `- Contact: ${facts.contactEmail}` : "",
    facts.disclaimer ? `- Its own note to readers: ${facts.disclaimer}` : "",
    brandVoice ? `\n${brandVoice}` : "",
    "",
    "Rules:",
    "- Never state anything that is not given above: no follower counts, awards, years of experience, employers, results or promises of income.",
    "- An email address or a web address may appear only if it is given above, copied exactly. Never make one up from the name or the handle.",
    `- Name another platform (YouTube, Instagram, Facebook, X, LinkedIn and so on) only if it is listed under “Where else it is”${facts.links.length ? "" : ", and none is listed, so name none"}.`,
    facts.cadence ? "- How often it posts may be said only as given above." : "- How often it posts is not given, so do not say “every week”, “weekly”, “daily” or anything like it.",
    "- Mention only the topics listed above; do not add topics of your own.",
    "- Say nothing about who the owner is (a job, a title, an employer, a qualification) beyond the words given above.",
    "- If the brand's own words above say “I” or “my”, write as that one person (I, my), not “we”.",
    "- Plain words, active voice, no clichés (“passionate”, “unlock”, “journey”, “game-changer”), no hashtags except where a field asks for keywords, at most one emoji in a field and none in LinkedIn or the keywords.",
    "- Stay within each field's character limit: shorter is better than cut off.",
    "- The YouTube description, in this order with an empty line between the parts: one or two sentences with the promise; one sentence saying who it is for; the line “On this channel:” followed by three to five of the topics, each on its own line starting with “• ”; one line asking the reader to subscribe (with how often it posts only if that is given); then the other places and the contact, each on its own line, only if given.",
    "- The YouTube keywords: 10 to 20 search phrases separated by commas, the brand name first.",
    "- The Instagram bio: up to three short lines separated by line breaks.",
    "",
    "Fields:",
    ...fields,
    "",
    `Reply with only a JSON object with exactly these keys: ${PROFILE_FIELDS.map((f) => `"${f.key}"`).join(", ")}. Each value is a string.`,
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

// Reads the writer's reply. Anything that is not the object asked for is no draft.
export function parseProfileReply(text: string): Partial<ProfileTexts> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const out: Partial<ProfileTexts> = {};
    for (const field of PROFILE_FIELDS) {
      const value = raw[field.key];
      if (typeof value === "string" && value.trim()) out[field.key] = value;
      else if (Array.isArray(value)) out[field.key] = value.map(String).join(", ");
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

// Claims a profile must not make unless the brand gave them: numbers of
// followers or clients, awards, guarantees.
const UNFOUNDED = /\b\d[\d,.]*\s*(k|m|million|thousand|lakh|crore)?\+?\s*(followers|subscribers|clients|students|customers|views)\b|\b(award[- ]winning|best[- ]selling|guaranteed?|#1|number one|world[- ]class)\b|\b\d+\+?\s*years?\b/i;
// How often the brand posts. "Weekly" and "every week" are always a schedule;
// "daily" and "every day" only beside a word for what is posted, so "your
// daily work" is left alone.
const POSTED = "videos?|posts?|reels?|shorts?|episodes?|content|guides?|tips?|uploads?|updates?|insights?|stories|newsletters?|tutorials?|lessons?|breakdowns?";
const POSTING = "post|posts|posting|upload|uploads|uploading|publish|publishes|publishing";
const EVERYDAY = "(?:daily|every\\s+day)(?!\\s+(?:life|lives|work|tasks?|routines?|use|grind|jobs?|commute|living|chores|habits?|workflows?|needs|problems?))";
const FREQUENCY = new RegExp(
  [
    "\\b(?:every|each)\\s+(?:other\\s+)?(?:week|weekday|weekend|month|fortnight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b",
    "\\b(?:weekly|fortnightly|bi-?weekly|monthly|twice\\s+a\\s+(?:day|week|month)|\\d+\\s*(?:x|times)\\s*(?:a|per)\\s*(?:day|week|month))\\b",
    `\\b${EVERYDAY}\\s+(?:[\\w-]+\\s+){0,2}(?:${POSTED})\\b`,
    `\\b(?:${POSTED}|${POSTING})\\s+(?:[\\w-]+\\s+){0,3}${EVERYDAY}\\b`,
  ].join("|"),
  "i",
);
// The unit of a rhythm, so "weekly guides" agrees with "New videos every week".
function rhythm(text: string): string {
  const lower = text.toLowerCase();
  if (/fortnight|bi-?weekly|every other week/.test(lower)) return "fortnight";
  if (/week|monday|tuesday|wednesday|thursday|friday|saturday|sunday/.test(lower)) return "week";
  if (/month/.test(lower)) return "month";
  if (/daily|day/.test(lower)) return "day";
  return "";
}
// What a bio says about its owner: a job, a title, a qualification. "IT" is
// matched in capitals only, so "make it professional" is not a job.
const TRADE = /\b(?:IT|I\.T\.)\s+(?:professional|engineer|leader|lead|manager|consultant|architect|specialist|expert|veteran|guy)\b/;
const PERSONAL = /\b(?:(?:tech|technology|software|data|cloud|product|finance|banking|marketing|engineering)\s+(?:professional|engineer|leader|lead|manager|consultant|architect|specialist|expert|veteran)|engineers?|developers?|programmers?|architects?|consultants?|founder|co-?founder|ceo|cto|entrepreneurs?|certified|mba|phd|iit(?:ian)?|iim|ex-[a-z]+|author|speaker|coach|mentor|specialist|veteran|scientist|analyst)\b/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL = /\b(?:https?:\/\/|www\.)[^\s)]+|\b[a-z0-9-]+\.(?:com|in|sg|io|co|net|org|me|tv|app)\b(?:\/[^\s)]*)?/gi;
const PLATFORMS: [RegExp, string][] = [
  [/\byoutube\b/i, "YouTube"],
  [/\binstagram\b|\binsta\b/i, "Instagram"],
  [/\bfacebook\b/i, "Facebook"],
  [/\blinkedin\b/i, "LinkedIn"],
  [/\btwitter\b|(?<![A-Za-z0-9])X(?![A-Za-z0-9])(?=[\s,.@]|$)/, "X"],
  [/\bwhatsapp\b/i, "WhatsApp"],
  [/\btiktok\b/i, "TikTok"],
  [/\bthreads\b/i, "Threads"],
  [/\btelegram\b/i, "Telegram"],
];

// Why a drafted text cannot be used, or "" when it can. A profile is the one
// place a wrong address or an invented claim does lasting harm, so anything
// the Brand Kit did not supply is refused: an email or web address, another
// platform, how often the brand posts, numbers and awards.
export function unfoundedIn(value: string, field: ProfileField, facts: ProfileFacts): string {
  const known = `${facts.tagline} ${facts.mission} ${facts.audience} ${facts.cadence}`.toLowerCase();
  const claim = UNFOUNDED.exec(value);
  if (claim && !known.includes(claim[0].toLowerCase())) return `it claims “${claim[0]}”, which the Brand Kit does not say`;

  const emails = value.match(EMAIL) ?? [];
  const givenEmail = facts.contactEmail.trim().toLowerCase();
  const strange = emails.find((email) => email.toLowerCase() !== givenEmail);
  if (strange) return `it gives the address ${strange}, which is not the contact in the Brand Kit`;

  const given = facts.links.map((link) => link.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, ""));
  for (const found of value.replace(EMAIL, " ").match(URL) ?? []) {
    const bare = found.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/^www\./, "").replace(/[.,;]+$/, "").replace(/\/+$/, "");
    if (!given.some((url) => url === bare || url.startsWith(`${bare}/`) || bare.startsWith(`${url}/`))) return `it gives the web address ${found}, which is not in the Brand Kit`;
  }

  // Another platform may be named only if the kit lists the brand there. A
  // field may always name its own platform.
  const listed = new Set(facts.links.map((link) => link.label.toLowerCase()));
  const here = field.channel.toLowerCase();
  for (const [pattern, name] of PLATFORMS) {
    if (!pattern.test(value)) continue;
    if (here.includes(name.toLowerCase()) || listed.has(name.toLowerCase())) continue;
    return `it says the brand is on ${name}, which the Brand Kit does not list`;
  }

  const often = FREQUENCY.exec(value);
  if (often && rhythm(often[0]) !== rhythm(facts.cadence)) return facts.cadence.trim() ? `it says “${often[0]}”, which is not the rhythm you gave (“${facts.cadence.trim()}”)` : `it says “${often[0]}”, and how often you post is not set`;

  // A job or a title may be given only in the brand's own words.
  const own = `${facts.name} ${known} ${facts.signOff} ${facts.topics.join(" ")}`.toLowerCase();
  const title = TRADE.exec(value) ?? PERSONAL.exec(value);
  if (title && !own.includes(title[0].toLowerCase())) return `it describes you as “${title[0]}”, which the Brand Kit does not say`;
  return "";
}

// A long text reads as paragraphs. A writer that used single line breaks
// throughout gets an empty line between the parts, with a list kept together
// under its heading. A text that already has paragraphs is left as written.
const BULLET = /^(?:[•\-–*▪◦✓→]|\d+[.)])\s/;
export function spaceParagraphs(text: string): string {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (/\n\s*\n/.test(text) || lines.length < 3) return text;
  return lines
    .map((line, index) => {
      if (index === 0) return line;
      const before = lines[index - 1];
      const inList = BULLET.test(line) && (before.endsWith(":") || BULLET.test(before));
      return `${inList ? "\n" : "\n\n"}${line}`;
    })
    .join("");
}

// Makes a draft safe to use. Each field is kept only if it is present, within
// reach of its limit and says nothing the brand did not give; a field that
// fails is taken from the texts assembled from the Brand Kit, and the reason
// is reported. The brand's own note to readers is added to the YouTube
// description when the writer left it out and there is room.
export function settleProfiles(draft: Partial<ProfileTexts> | null, template: ProfileTexts, facts: ProfileFacts): { texts: ProfileTexts; fromWriter: number; refused: string[] } {
  const texts = { ...template };
  const refused: string[] = [];
  let fromWriter = 0;
  for (const field of PROFILE_FIELDS) {
    const value = draft?.[field.key];
    if (typeof value !== "string" || !value.trim()) continue;
    const why = unfoundedIn(value, field, facts);
    if (why) {
      refused.push(`${field.channel} ${field.label.toLowerCase()}: ${why}`);
      continue;
    }
    // A draft far over its limit was not written for this field.
    if (length(value) > field.limit * 1.6) {
      refused.push(`${field.channel} ${field.label.toLowerCase()}: it was far too long`);
      continue;
    }
    // The long texts (a channel description, an "about") are set out as paragraphs.
    const laidOut = field.limit >= 1000 ? spaceParagraphs(value) : value;
    let fitted = field.key === "youtube_keywords" ? fitKeywords(value, field.limit) : fitTo(laidOut, field.limit);
    if (length(fitted) < Math.min(20, field.limit / 4)) continue;
    const note = facts.disclaimer.trim();
    if (field.key === "youtube_description" && note && !fitted.toLowerCase().includes(note.toLowerCase().slice(0, 30)) && length(`${fitted}\n\n${note}`) <= field.limit) fitted = `${fitted}\n\n${note}`;
    texts[field.key] = fitted;
    fromWriter += 1;
  }
  return { texts, fromWriter, refused };
}
