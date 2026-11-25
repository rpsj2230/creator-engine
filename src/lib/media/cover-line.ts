// The words on a video's cover (its thumbnail) and on its opening title card:
// a short line that says plainly what the video is about, so someone
// scrolling past knows in one second ("Singapore job offer? Ask these 4
// first", not "Four questions to ask before accepting").
//
// It is written once per title by the writer's AI (one tiny request, about a
// tenth of a US cent), checked here, and kept against the post. The owner
// can type their own on the post page, which is then always used. Without an
// accepted answer the title is shortened by rule (coverLine in cover.ts).
// Pure: the rules are tested directly.

export const COVER_LINE_MAX_WORDS = 7;
export const COVER_LINE_MAX_CHARS = 42;
// Kept in the activity log against the post (the latest entry wins):
// { line, key, by: "ai" | "owner" }. An owner's empty line hands the cover
// back to the AI.
export const COVER_LINE_ACTION = "content.cover_line";

export type CoverRecord = { line: string; key: string | null; by: "ai" | "owner" };

export function parseCoverRecord(details: unknown): CoverRecord | null {
  if (!details || typeof details !== "object") return null;
  const d = details as { line?: unknown; key?: unknown; by?: unknown };
  const line = typeof d.line === "string" ? d.line.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  if (!line) return null;
  return { line, key: typeof d.key === "string" ? d.key : null, by: d.by === "owner" ? "owner" : "ai" };
}

// The line to use from a saved record: the owner's always; the AI's only
// while the title and hook it was written from are unchanged.
export function savedCoverLine(record: CoverRecord | null, key: string): string | null {
  if (!record) return null;
  if (record.by === "owner") return record.line;
  return record.key === key ? record.line : null;
}

const SMALL = new Set("a an and or of to in on for your you with is are it its at by from this that how why what when which who into as be my our their the not no do does can than then so if vs i".split(" "));
const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

// A fingerprint of what the cover is written from: a new title or hook
// means a new line.
export function coverLineKey(title: string | null | undefined, hook: string | null | undefined): string {
  let h = 2166136261;
  for (const ch of `${tidy(title ?? "")}\u0001${tidy(hook ?? "")}`) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `t:${h.toString(36)}`;
}

// Names the cover must keep: places, products, groups and abbreviations in
// the title (Singapore, NRI, CPF, LangGraph). A title written in Title Case
// gives no signal from its capitals, so only its abbreviations count then.
export function keyTerms(title: string): string[] {
  const words = tidy(title).split(" ").map(bare).filter(Boolean);
  const later = words.slice(1).filter((w) => w.length > 3);
  const titleCase = later.length > 0 && later.filter((w) => /^\p{Lu}/u.test(w)).length / later.length > 0.5;
  const out: string[] = [];
  words.forEach((w, i) => {
    const acronym = /^[A-Z][A-Z0-9]{1,5}s?$/.test(w);
    const name = !titleCase && i > 0 && /^\p{Lu}\p{Ll}/u.test(w) && !SMALL.has(w.toLowerCase());
    if ((acronym || name) && !out.some((t) => t.toLowerCase() === w.toLowerCase())) out.push(w);
  });
  return out.slice(0, 4);
}

// "Singapore" is kept by "Singaporean"; "NRIs" by "NRI".
const mentions = (line: string, term: string) => {
  const stem = term.toLowerCase().replace(/s$/, "");
  const cut = stem.length > 5 ? stem.slice(0, stem.length - 1) : stem;
  return line.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(cut));
};

// The model's answer as a clean line: its first line, without quotes, a
// "Cover:" label, emojis, hashtags or a closing full stop.
export function cleanCoverLine(text: string): string {
  const first = String(text ?? "").replace(/```[a-z]*\n?/gi, "").split(/\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return tidy(
    first
      .replace(/^(cover( words| line| text)?|thumbnail( text)?|answer)\s*[:\-–]\s*/i, "")
      .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
      .replace(/^["'“”‘’*`]+|["'“”‘’*`]+$/g, "")
      .replace(/[.।]+$/u, ""),
  );
}

// The line if it is fit for the cover, else null (the title is shortened by
// rule instead, and the AI is asked again next time).
export function acceptCoverLine(text: string, title: string): string | null {
  const line = cleanCoverLine(text);
  const words = line.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > COVER_LINE_MAX_WORDS || line.length > COVER_LINE_MAX_CHARS) return null;
  if (/[#@]|https?:|www\./i.test(line)) return null;
  // It must name what the title names (at least one of its key names).
  const terms = keyTerms(title);
  if (terms.length > 0 && !terms.some((t) => mentions(line, t))) return null;
  return line;
}

export function coverLinePrompt(opts: { title: string; hook?: string | null; script?: string | null; language?: string | null }): string {
  const about = tidy(opts.script ?? "").slice(0, 500);
  const hindi = /hindi/i.test(opts.language ?? "") || /[ऀ-ॿ]/.test(opts.title);
  return [
    "Write the words for the cover image (thumbnail) of a short vertical video. People scrolling decide in about one second whether to watch, from these words alone.",
    "",
    `Title: ${tidy(opts.title)}`,
    opts.hook ? `Opening line: ${tidy(opts.hook)}` : "",
    about ? `What it covers: ${about}` : "",
    "",
    "Rules:",
    "- 3 to 6 words, at most 38 characters.",
    "- Say plainly who or what it is about: keep the place, product or group the title names (for example Singapore, NRI, CPF, AI agent).",
    "- Make the viewer want the answer: a clear promise, a number, or a short question. Write numbers as digits.",
    "- True to the video: no claim it does not make, no clickbait, no emojis, hashtags or quotation marks.",
    hindi ? "- Write it in Hindi, in Devanagari, as the title is." : "- Write it in the same language as the title.",
    'Examples of the shape only (other topics): "UPI abroad? 3 ways that work" · "Your CPF in 60 seconds" · "1 AI agent, 1 job"',
    "",
    "Answer with the cover words only, on one line.",
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}
