// Editing the owner's own footage into a short video.
//
// A raw take is not a script: it has a false start, a sentence said twice, a
// remark to someone off camera, long pauses and an untidy ending. The editor
// listens to it (speech recognition gives every word and its time), marks what
// is plainly not meant to be kept, asks the brand's writer which sentences make
// the strongest short, and then cuts and joins only those. Everything here is
// pure, so each decision can be tested; the worker runs the tools.
//
// Footage with no speech is handled differently: it is cut into its separate
// shots, which become clips in the library for posts to use as visuals.

export type HeardWord = { w: string; s: number; e: number; p?: number };
export type Sentence = { id: number; start: number; end: number; text: string; words: HeardWord[] };
export type Flag = "false_start" | "retake" | "meta" | "filler_only";
export type Cut = { start: number; end: number; ids: number[] };

// How long a finished short should be, and what counts as "has speech".
export const FOOTAGE_TARGET_SECONDS = 45;
export const FOOTAGE_MAX_SECONDS = 75;
export const FOOTAGE_MIN_SECONDS = 6;
export const SPEECH_SHARE_FOR_TALK = 0.2;
export const MIN_WORDS_FOR_TALK = 12;

const SENTENCE_END = /[.?!।॥]["')\]]*$/;
// A pause this long ends a sentence even where no full stop was heard.
const SENTENCE_GAP = 0.9;
const FILLERS = new Set(["um", "uh", "uhh", "umm", "erm", "er", "hmm", "mm", "ah", "aa", "eh", "अं", "उम"]);
// Words a finished sentence does not end on.
const DANGLING = new Set(["to", "the", "a", "an", "and", "or", "but", "of", "in", "on", "at", "for", "with", "that", "is", "are", "so", "because", "about", "my", "your", "it", "goes"]);
// A speaker talking about the recording rather than to the audience.
const META = [
  /\bis (this|it) recording\b/i,
  /\b(let me|i'?ll|let's) (start|try|do|say) (that |it |this )?(again|over)\b/i,
  /\bstart(ing)? (again|over)\b/i,
  /\b(take|attempt) (two|three|four|2|3|4)\b/i,
  /\bone more time\b/i,
  /\b(stop|end|cut) (the |this )?(recording|video|camera)\b/i,
  /\b(cut|scrap|delete|ignore) that\b/i,
  /\bsorry about (the|that)\b/i,
  /\bwhere was i\b/i,
  /\b(okay|ok|alright),? (i think )?that'?s (it|all)\b/i,
  /\b(फिर से|दोबारा) (शुरू|बोल)/,
  /\bरिकॉर्डिंग\b/,
];

// Words that throw away what was just said.
const RESTART = [/\b(let me|i'?ll|let's) (start|try|do|say) (that |it |this )?(again|over)\b/i, /\bstart(ing)? (again|over)\b/i, /\b(take|attempt) (two|three|four|2|3|4)\b/i, /\bone more time\b/i, /\b(cut|scrap|delete|ignore) that\b/i, /\b(फिर से|दोबारा) (शुरू|बोल)/];

const bare = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']/gu, "");
const norm = (text: string): string[] => text.split(/\s+/).map(bare).filter((w) => w && !FILLERS.has(w));

// Whether the recording is someone talking (edit the talk) or footage without
// meaningful speech (cut it into clips).
export function isTalk(words: HeardWord[], duration: number): boolean {
  if (words.length < MIN_WORDS_FOR_TALK || !(duration > 0)) return false;
  const speech = words.reduce((sum, w) => sum + Math.max(0, w.e - w.s), 0);
  return speech / duration >= SPEECH_SHARE_FOR_TALK;
}

// Groups the words into sentences: at a full stop, question mark or
// exclamation mark, and at any long pause.
export function toSentences(words: HeardWord[]): Sentence[] {
  const sentences: Sentence[] = [];
  let current: HeardWord[] = [];
  const flush = () => {
    if (current.length === 0) return;
    sentences.push({ id: sentences.length, start: current[0].s, end: current[current.length - 1].e, text: current.map((w) => w.w).join(" ").replace(/\s+([,.?!])/g, "$1"), words: current });
    current = [];
  };
  words.forEach((word, i) => {
    const previous = current[current.length - 1];
    if (previous && word.s - previous.e >= SENTENCE_GAP) flush();
    current.push(word);
    const next = words[i + 1];
    if (SENTENCE_END.test(word.w) && (!next || next.s - word.e >= 0.12 || /^[\p{Lu}\p{Lo}]/u.test(next.w))) flush();
  });
  flush();
  return sentences;
}

// How alike two sentences are, by the words they share (0 to 1).
export function similarity(a: string, b: string): number {
  const x = new Set(norm(a));
  const y = new Set(norm(b));
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / Math.min(x.size, y.size);
}

// How many opening words two sentences have in common.
function sharedOpening(a: string, b: string): number {
  const x = norm(a);
  const y = norm(b);
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n += 1;
  return n;
}

// Marks what is plainly not meant to be kept. These are certain enough to act
// on without a model: nothing but "um", talk about the recording itself, a
// sentence that was broken off, and a sentence that was then said again.
export function flagSentences(sentences: Sentence[]): Map<number, Flag[]> {
  const flags = new Map<number, Flag[]>();
  const add = (id: number, flag: Flag) => flags.set(id, [...(flags.get(id) ?? []), flag]);
  sentences.forEach((sentence, i) => {
    const words = norm(sentence.text);
    if (words.length === 0) add(sentence.id, "filler_only");
    if (META.some((pattern) => pattern.test(sentence.text))) add(sentence.id, "meta");
    const next = sentences[i + 1];
    // Said again: the next sentence (or the one after) starts the same way or
    // repeats most of it. The later take is the one the speaker meant.
    for (const later of sentences.slice(i + 1, i + 3)) {
      const opening = sharedOpening(sentence.text, later.text);
      if ((opening >= 4 && opening >= Math.min(words.length, 6) - 2) || (words.length >= 4 && similarity(sentence.text, later.text) >= 0.8 && norm(later.text).length >= words.length)) {
        add(sentence.id, "retake");
        break;
      }
    }
    // Abandoned: the speaker then says "let me start again".
    if (next && RESTART.some((pattern) => pattern.test(next.text)) && words.length > 0 && !(flags.get(sentence.id) ?? []).length) add(sentence.id, "false_start");
    // Broken off: it trails away on a joining word, or stops without an ending
    // and a long pause follows.
    const last = words[words.length - 1];
    const ended = SENTENCE_END.test(sentence.text.trim()) && !DANGLING.has(last ?? "");
    const pauseAfter = next ? next.start - sentence.end : 0;
    const marked = flags.get(sentence.id) ?? [];
    if (words.length > 0 && !marked.includes("retake") && !marked.includes("false_start") && (DANGLING.has(last ?? "") || (!ended && pauseAfter >= 1.5))) add(sentence.id, "false_start");
  });
  return flags;
}

const seconds = (sentences: Sentence[]) => sentences.reduce((sum, s) => sum + (s.end - s.start), 0);

// The plan used when no model answers: everything that is not marked, in the
// order it was said, up to the longest a short may be.
export function rulesPlan(sentences: Sentence[], flags: Map<number, Flag[]>, max = FOOTAGE_MAX_SECONDS): number[] {
  const keep: Sentence[] = [];
  for (const sentence of sentences) {
    if ((flags.get(sentence.id) ?? []).length > 0) continue;
    if (seconds([...keep, sentence]) > max) break;
    keep.push(sentence);
  }
  return keep.map((s) => s.id);
}

// What the writer is asked: which sentences make the strongest short.
export function planPrompt(opts: { sentences: Sentence[]; flags: Map<number, Flag[]>; target?: number; max?: number; language?: string }): string {
  const target = opts.target ?? FOOTAGE_TARGET_SECONDS;
  const max = opts.max ?? FOOTAGE_MAX_SECONDS;
  const lines = opts.sentences
    .filter((s) => !(opts.flags.get(s.id) ?? []).includes("filler_only"))
    .map((s) => {
      const marks = opts.flags.get(s.id) ?? [];
      const note = marks.includes("retake") ? " [said again just after: drop this one]" : marks.includes("false_start") ? " [broken off]" : marks.includes("meta") ? " [about the recording, not for the audience]" : "";
      return `${s.id}. (${(s.end - s.start).toFixed(1)}s) ${s.text}${note}`;
    });
  return [
    "You are editing a raw video recording of the brand's owner speaking to camera into one short vertical video.",
    "Below is everything that was said, one numbered sentence per line with its length. Choose the sentences to KEEP.",
    "",
    "Rules:",
    "- Keep the sentences in the order they were spoken. Do not reorder, rewrite or invent anything: the video can only use what was actually said.",
    "- Open on the strongest sentence that works as a hook; drop any warm-up before it.",
    "- Drop false starts, repeats (keep the best take, usually the later one), asides, apologies, anything about the recording itself, and anything off the main point.",
    "- What remains must read as one clear, complete line of thought, and end on a finished thought or a call to action.",
    `- Aim for about ${target} seconds in total, never more than ${max}. If the good material is shorter, keep it shorter.`,
    "",
    `Also write, in ${opts.language || "English"}: a title of at most 8 words, a caption of 1 to 3 sentences for the post, and 4 to 6 hashtags without the # sign.`,
    "",
    'Reply with only a JSON object: {"keep": number[], "title": string, "caption": string, "hashtags": string[]}.',
    "",
    "Sentences:",
    ...lines,
  ].join("\n");
}

export type PlanReply = { keep: number[]; title: string; caption: string; hashtags: string[] };

// Reads the writer's reply. Anything that is not the object asked for is no plan.
export function parsePlan(text: string): PlanReply | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    if (!Array.isArray(raw.keep)) return null;
    const keep = raw.keep.map(Number).filter((n) => Number.isInteger(n) && n >= 0);
    if (keep.length === 0) return null;
    const hashtags = Array.isArray(raw.hashtags) ? raw.hashtags.map((h) => String(h).replace(/^#+/, "").replace(/\s+/g, "").trim()).filter(Boolean).slice(0, 8) : [];
    return { keep, title: String(raw.title ?? "").trim().slice(0, 120), caption: String(raw.caption ?? "").trim().slice(0, 600), hashtags };
  } catch {
    return null;
  }
}

// Makes a plan safe to cut. Whatever the writer chose, the result is always
// made of real sentences, in the order they were spoken, without a sentence
// that was said again or is only "um", and within the longest a short may be.
// A choice that leaves too little falls back to the plan by rule.
export function settlePlan(chosen: number[] | null, sentences: Sentence[], flags: Map<number, Flag[]>, opts: { max?: number; min?: number } = {}): { keep: number[]; by: "writer" | "rules" } {
  const max = opts.max ?? FOOTAGE_MAX_SECONDS;
  const min = opts.min ?? FOOTAGE_MIN_SECONDS;
  const byId = new Map(sentences.map((s) => [s.id, s]));
  const rules = rulesPlan(sentences, flags, max);
  if (!chosen) return { keep: rules, by: "rules" };
  const never = (id: number) => (flags.get(id) ?? []).some((f) => f === "retake" || f === "filler_only");
  let keep = [...new Set(chosen)].filter((id) => byId.has(id) && !never(id)).sort((a, b) => a - b);
  // Too long: sentences come off the end until it fits.
  while (keep.length > 1 && seconds(keep.map((id) => byId.get(id) as Sentence)) > max) keep = keep.slice(0, -1);
  const length = seconds(keep.map((id) => byId.get(id) as Sentence));
  const rulesLength = seconds(rules.map((id) => byId.get(id) as Sentence));
  // Too little kept to be a video, when the recording clearly had more.
  if (keep.length === 0 || (length < min && rulesLength >= min)) return { keep: rules, by: "rules" };
  return { keep, by: "writer" };
}

// Where to cut. Each kept sentence gets a little room before and after, never
// reaching into the words on either side; sentences that follow one another
// without a real pause stay as one piece, so there is no cut to see.
export function cutsFor(keep: number[], sentences: Sentence[], duration: number, opts: { lead?: number; trail?: number; join?: number } = {}): Cut[] {
  const lead = opts.lead ?? 0.14;
  const trail = opts.trail ?? 0.22;
  const join = opts.join ?? 0.45;
  const byId = new Map(sentences.map((s) => [s.id, s]));
  const order = sentences.map((s) => s.id);
  const cuts: Cut[] = [];
  for (const id of [...keep].sort((a, b) => a - b)) {
    const sentence = byId.get(id);
    if (!sentence) continue;
    const index = order.indexOf(id);
    const before = index > 0 ? sentences[index - 1].end : 0;
    const after = index < sentences.length - 1 ? sentences[index + 1].start : duration;
    const start = Math.max(0, Math.max(before + 0.02, sentence.start - lead));
    const end = Math.min(duration, Math.max(sentence.end + 0.04, Math.min(after - 0.02, sentence.end + trail)));
    const last = cuts[cuts.length - 1];
    // Next to the previous kept sentence in the recording, with no long pause.
    if (last && last.ids[last.ids.length - 1] === sentences[index - 1]?.id && sentence.start - sentences[index - 1].end <= join) {
      last.end = end;
      last.ids.push(id);
    } else {
      cuts.push({ start, end, ids: [id] });
    }
  }
  return cuts.filter((c) => c.end - c.start >= 0.3).map((c) => ({ ...c, start: Math.round(c.start * 1000) / 1000, end: Math.round(c.end * 1000) / 1000 }));
}

export type EditedWord = { text: string; start: number; end: number; scene: number };

// The kept words on the new timeline, for captions that sit exactly on them.
export function editedWords(cuts: Cut[], sentences: Sentence[]): EditedWord[] {
  const byId = new Map(sentences.map((s) => [s.id, s]));
  const out: EditedWord[] = [];
  let offset = 0;
  cuts.forEach((cut, scene) => {
    for (const id of cut.ids) {
      for (const word of byId.get(id)?.words ?? []) {
        if (FILLERS.has(bare(word.w))) continue;
        const start = offset + Math.max(0, word.s - cut.start);
        out.push({ text: word.w, start, end: Math.max(start + 0.05, offset + Math.min(cut.end, word.e) - cut.start), scene });
      }
    }
    offset += cut.end - cut.start;
  });
  // A word stays lit until the next one starts.
  return out.map((word, i) => (i < out.length - 1 && out[i + 1].scene === word.scene ? { ...word, end: Math.max(word.end, out[i + 1].start) } : word));
}

export const cutsSeconds = (cuts: Cut[]): number => Math.round(cuts.reduce((sum, c) => sum + (c.end - c.start), 0) * 100) / 100;

// The words of the finished video, as a script for the post.
export function keptScript(cuts: Cut[], sentences: Sentence[]): string {
  const byId = new Map(sentences.map((s) => [s.id, s]));
  return cuts
    .flatMap((c) => c.ids)
    .map((id) => (byId.get(id)?.words ?? []).filter((w) => !FILLERS.has(bare(w.w))).map((w) => w.w).join(" "))
    .join(" ")
    .replace(/\s+([,.?!])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// FFmpeg arguments that cut the kept pieces out of the recording and join
// them into one vertical video with its own sound. Every other piece is shown
// very slightly closer, which makes a cut read as a change of shot rather
// than a jump. Sound gets a tiny fade at each join so no click is heard.
export function footageCutArgs(opts: { input: string; cuts: Cut[]; width: number; height: number; fps: number; out: string; punchIn?: number }): string[] {
  const { cuts, width: W, height: H, fps } = opts;
  if (cuts.length === 0) throw new Error("There is nothing to cut.");
  const zoom = opts.punchIn ?? 1.07;
  const even = (n: number) => Math.round(n / 2) * 2;
  const inputs: string[] = [];
  const filters: string[] = [];
  cuts.forEach((cut, i) => {
    const length = cut.end - cut.start;
    inputs.push("-ss", cut.start.toFixed(3), "-t", length.toFixed(3), "-i", opts.input);
    const closer = i % 2 === 1 && zoom > 1 ? `,scale=${even(W * zoom)}:${even(H * zoom)},crop=${W}:${H}` : "";
    filters.push(`[${i}:v]fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}${closer},setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
    const fadeOut = Math.max(0, length - 0.03).toFixed(3);
    filters.push(`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,afade=t=in:st=0:d=0.02,afade=t=out:st=${fadeOut}:d=0.03,asetpts=PTS-STARTPTS[a${i}]`);
  });
  filters.push(`${cuts.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${cuts.length}:v=1:a=1[v][a]`);
  return ["-y", "-hide_banner", ...inputs, "-filter_complex", filters.join(";"), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", opts.out];
}

// ------------------------------------------------------------------ footage without speech
export type Shot = { start: number; end: number };

// The times FFmpeg's scene detector printed, one per change of shot.
export function parseSceneTimes(log: string): number[] {
  return [...log.matchAll(/pts_time:\s*([0-9.]+)/g)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n > 0);
}

// The pieces worth keeping as clips: each shot's steady middle, a few seconds
// long. A recording that is one long shot is sampled at even intervals.
export function clipsFor(sceneTimes: number[], duration: number, opts: { max?: number; shortest?: number; longest?: number } = {}): Shot[] {
  const max = opts.max ?? 8;
  const shortest = opts.shortest ?? 2;
  const longest = opts.longest ?? 6;
  if (!(duration > shortest)) return [];
  const edges = [0, ...[...new Set(sceneTimes)].filter((t) => t > 0.2 && t < duration - 0.2).sort((a, b) => a - b), duration];
  let shots: Shot[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    // Stay a little inside the shot, away from the change on either side.
    const start = edges[i] + 0.25;
    const end = edges[i + 1] - 0.25;
    if (end - start < shortest) continue;
    const length = Math.min(longest, end - start);
    const from = start + (end - start - length) / 2;
    shots.push({ start: from, end: from + length });
  }
  if (shots.length <= 1 && duration >= shortest * 3) {
    // One long shot: take evenly spaced pieces of it.
    const count = Math.min(max, Math.max(2, Math.floor(duration / (longest * 2))));
    const step = duration / count;
    shots = Array.from({ length: count }, (_, i) => {
      const length = Math.min(longest, step * 0.8);
      const from = i * step + (step - length) / 2;
      return { start: from, end: from + length };
    });
  }
  // Too many: keep the longest, in their original order.
  if (shots.length > max) {
    const keep = new Set([...shots].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, max));
    shots = shots.filter((s) => keep.has(s));
  }
  return shots.map((s) => ({ start: Math.round(s.start * 1000) / 1000, end: Math.round(s.end * 1000) / 1000 }));
}

// FFmpeg arguments that save one clip from the recording as it is (no crop:
// the video builder fits it to the frame when a post uses it).
export function clipArgs(opts: { input: string; shot: Shot; out: string }): string[] {
  return ["-y", "-hide_banner", "-ss", opts.shot.start.toFixed(3), "-t", (opts.shot.end - opts.shot.start).toFixed(3), "-i", opts.input, "-an", "-vf", "scale='min(1920,iw)':-2,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", opts.out];
}
