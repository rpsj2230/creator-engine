// Captions for a video, shown the way people expect on a short video: a few
// large words at a time, each word appearing as it is spoken, with the word
// being said in the brand's accent colour. Two rules hold for every video:
//
//   1. The words are readable on any picture. They are large and bold, have a
//      thick dark outline and a shadow, and sit on a dark band that is laid
//      over the lower part of the frame (see CAPTION_SCRIM), so a bright or
//      busy image can never swallow them.
//   2. The words keep time with the voice. Each scene's length is taken from
//      the recording, and inside a scene every word is given its share of the
//      time by how long it takes to say.
//
// Pure, so the timing and the drawing instructions can be tested. The worker
// writes the result to a subtitle file and FFmpeg burns it in.

const DEVANAGARI = /[ऀ-ॿ]/;
const SENTENCE_END = /[.?!।॥]+["')\]]*$/;
const CLAUSE_END = /[,;:–—]+["')\]]*$/;

export type CaptionScene = { text: string; seconds: number };
export type TimedWord = { text: string; start: number; end: number; scene: number };
export type CaptionChunk = { words: TimedWord[]; start: number; end: number };

// The dark band behind the captions: it covers the lower part of the frame,
// fades in from clear at its top edge and is at full strength well above the
// words.
export const CAPTION_SCRIM = { height: 0.62, strength: 0.66, rampShare: 0.36 };

// Where and how big the words are, as shares of the frame. In a vertical
// video with the owner as presenter the words sit higher (presenterBottom),
// just under the board, so the owner's circle goes below them (circleLayout).
export const CAPTION_LAYOUT = { fontSize: 0.118, outline: 0.0085, shadow: 0.0045, sideMargin: 0.07, bottomMargin: 0.27, presenterBottom: 0.43 };

// At most this much is on screen at once.
export const CHUNK_WORDS = 3;
export const CHUNK_CHARS = 16;

// How long a word takes to say, in rough beats: one per syllable, with a
// little for the gap before the next word.
export function wordBeats(word: string): number {
  const bare = word.replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  if (!bare) return 0.4;
  let beats: number;
  if (DEVANAGARI.test(bare)) {
    // One beat per written syllable: letters, less the joined half-letters.
    const letters = (bare.match(/[ऄ-हक़-ॡॲ-ॿ]/g) ?? []).length;
    const joined = (bare.match(/्/g) ?? []).length;
    beats = Math.max(1, letters - joined);
  } else if (/^\d+$/.test(bare)) {
    // A number is read out digit group by digit group.
    beats = Math.max(1, Math.min(6, bare.length * 1.1));
  } else {
    const groups = (bare.toLowerCase().match(/[aeiouy]+/g) ?? []).length;
    // A final silent "e" is not a syllable ("make", "time").
    const silentE = /[^aeiou]e$/i.test(bare) && groups > 1 ? 1 : 0;
    beats = Math.max(1, groups - silentE);
  }
  return beats + 0.35;
}

// The pause a speaker leaves after a word, from its punctuation.
export function pauseBeats(word: string): number {
  if (SENTENCE_END.test(word)) return 1.6;
  if (CLAUSE_END.test(word)) return 0.8;
  return 0;
}

// A stretch of silence in the recording, in seconds: [start, end].
export type Silence = [number, number];

// Reads the pauses FFmpeg's silence detector reports.
export function parseSilences(log: string): Silence[] {
  const starts = [...log.matchAll(/silence_start:\s*(-?[0-9.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...log.matchAll(/silence_end:\s*([0-9.]+)/g)].map((m) => Number(m[1]));
  const out: Silence[] = [];
  for (let i = 0; i < Math.min(starts.length, ends.length); i++) {
    if (Number.isFinite(starts[i]) && Number.isFinite(ends[i]) && ends[i] > starts[i]) out.push([starts[i], ends[i]]);
  }
  return out;
}

// Shares a stretch of speech among its words by how long each takes to say.
// Pauses at punctuation inside the stretch take their share; the pause after
// the last word is counted only when the stretch includes it.
function spread(words: string[], from: number, to: number, scene: number, lastPause: boolean): TimedWord[] {
  const beats = words.map((w, i) => wordBeats(w) + (i < words.length - 1 || lastPause ? pauseBeats(w) : 0));
  const total = beats.reduce((sum, b) => sum + b, 0);
  const span = Math.max(0, to - from);
  let at = 0;
  return words.map((text, i) => {
    const start = from + (total > 0 ? (at / total) * span : 0);
    at += beats[i];
    return { text, start, end: from + (total > 0 ? (at / total) * span : span), scene };
  });
}

// How far a measured pause may be from where a comma or full stop was
// expected and still be taken as that pause.
const PAUSE_TOLERANCE = 0.8;

// Places one scene's words. First they share the scene by how long each takes
// to say. Then each comma, colon or full stop inside the scene is matched to
// the pause in the recording nearest to where it was expected, and the words
// on either side are placed exactly up to and from that pause.
function placeScene(words: string[], from: number, to: number, scene: number, inside: Silence[], lastPause: boolean): TimedWord[] {
  const estimate = spread(words, from, to, scene, lastPause);
  const marks = words.map((_, i) => i).filter((i) => i < words.length - 1 && pauseBeats(words[i]) > 0);
  if (marks.length === 0 || inside.length === 0) return estimate;

  // Where each pause was expected: the gap between a marked word's end and
  // the start of the next word, less the word's own share of that time.
  const expected = (i: number) => {
    const share = pauseBeats(words[i]) / (wordBeats(words[i]) + pauseBeats(words[i]));
    return estimate[i].end - ((estimate[i].end - estimate[i].start) * share) / 2;
  };
  const pairs = marks
    .flatMap((mark) => inside.map((pause, j) => ({ mark, j, distance: Math.abs(expected(mark) - (pause[0] + pause[1]) / 2) })))
    .filter((pair) => pair.distance <= PAUSE_TOLERANCE)
    .sort((a, b) => a.distance - b.distance);
  const anchors: { mark: number; j: number }[] = [];
  for (const pair of pairs) {
    const clash = anchors.some((a) => a.mark === pair.mark || a.j === pair.j || a.mark < pair.mark !== a.j < pair.j);
    if (!clash) anchors.push(pair);
  }
  if (anchors.length === 0) return estimate;
  anchors.sort((a, b) => a.mark - b.mark);

  const placed: TimedWord[] = [];
  let first = 0;
  let at = from;
  for (const anchor of anchors) {
    const part = words.slice(first, anchor.mark + 1);
    const until = inside[anchor.j][0];
    // Every part needs a believable amount of time, or the match is wrong.
    if (until - at < Math.max(0.12, part.length * 0.08)) return estimate;
    placed.push(...spread(part, at, until, scene, false));
    first = anchor.mark + 1;
    at = inside[anchor.j][1];
  }
  const rest = words.slice(first);
  if (to - at < Math.max(0.12, rest.length * 0.08)) return estimate;
  placed.push(...spread(rest, at, to, scene, lastPause));
  return placed;
}

// When each word is spoken. Scenes follow one another without gaps; `tail` is
// the silence kept after the last word of the video, which belongs to the
// last scene and must not stretch its words. With the pauses measured in the
// recording, the timing is taken from the voice itself (see placeScene).
export function timeWords(scenes: CaptionScene[], tail = 0, silences: Silence[] = []): TimedWord[] {
  const out: TimedWord[] = [];
  let sceneStart = 0;
  scenes.forEach((scene, index) => {
    const length = Math.max(0, scene.seconds);
    const sceneEnd = sceneStart + length;
    let speechEnd = sceneStart + Math.max(0.2, index === scenes.length - 1 ? length - tail : length);
    const words = scene.text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    // The pause that closes the scene: speech ends where it begins.
    const closing = silences.find(([s, e]) => s > sceneStart + 0.3 && s < sceneEnd && e >= sceneEnd - 0.15);
    if (closing) speechEnd = Math.min(speechEnd, closing[0]);
    const inside = silences.filter(([s, e]) => s > sceneStart + 0.15 && e < speechEnd - 0.15);
    out.push(...placeScene(words, sceneStart, speechEnd, index, inside, !closing));
    sceneStart = sceneEnd;
  });
  return out;
}

// What is shown for a word: the punctuation that only marks a pause is left
// out, as on any captioned video; question and exclamation marks stay.
export function shownWord(word: string): string {
  return word
    .replace(/[{}\\]/g, "")
    .replace(/^["“”'‘’(\[]+/, "")
    .replace(/["“”'‘’)\]]+$/, "")
    .replace(/[.,;:।॥–—]+$/, "")
    .trim();
}

// Small joining words. A group that ends on one reads badly ("fails because"),
// so the word is carried into the next group instead.
const JOINING = new Set(["a", "an", "the", "and", "or", "but", "so", "because", "to", "of", "in", "on", "at", "for", "with", "from", "by", "as", "that", "your", "my", "our", "their", "is", "are", "if", "when", "then", "than", "like", "और", "या", "का", "की", "के", "को", "से", "में", "पर", "कि", "तो", "जब"]);
const isJoining = (word: TimedWord) => JOINING.has(shownWord(word.text).toLowerCase());

// Groups the words into what is on screen together: a few words, never across
// a change of picture, ending where the speaker pauses when that is near, and
// not on a small joining word. A single left-over word joins its neighbour.
export function chunkWords(words: TimedWord[], opts: { maxWords?: number; maxChars?: number } = {}): CaptionChunk[] {
  const maxWords = opts.maxWords ?? CHUNK_WORDS;
  const maxChars = opts.maxChars ?? CHUNK_CHARS;
  const length = (list: TimedWord[]) => list.reduce((sum, w) => sum + shownWord(w.text).length, 0) + Math.max(0, list.length - 1);
  const groups: TimedWord[][] = [];
  let current: TimedWord[] = [];
  const flush = () => {
    if (current.length > 0) groups.push(current);
    current = [];
  };
  for (const word of words) {
    if (!shownWord(word.text)) continue;
    const last = current[current.length - 1];
    if (last && last.scene !== word.scene) flush();
    else if (last && (current.length >= maxWords || length([...current, word]) > maxChars)) {
      // Do not leave a joining word dangling at the end of the group.
      const carried = current.length >= 2 && isJoining(last) && !SENTENCE_END.test(last.text) ? current.pop() : undefined;
      flush();
      if (carried) current.push(carried);
    }
    current.push(word);
    // A group never runs across a pause; a word left alone by this joins its
    // neighbour below.
    if (SENTENCE_END.test(word.text) || CLAUSE_END.test(word.text)) flush();
  }
  flush();

  // A word left on its own joins the group before it (or after it) when that
  // still fits comfortably, the same picture is showing, and no pause divides them.
  const roomy = Math.round(maxChars * 1.25);
  const merged: TimedWord[][] = [];
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const before = merged[merged.length - 1];
    const next = groups[i + 1];
    const fits = (a: TimedWord[], b: TimedWord[]) => a[0].scene === b[0].scene && a.length + b.length <= maxWords + 1 && length([...a, ...b]) <= roomy;
    const pausesAfter = (g: TimedWord[]) => SENTENCE_END.test(g[g.length - 1].text) || CLAUSE_END.test(g[g.length - 1].text);
    if (group.length === 1 && before && !pausesAfter(before) && fits(before, group)) before.push(...group);
    else if (group.length === 1 && next && !pausesAfter(group) && fits(group, next)) {
      merged.push([...group, ...next]);
      i++;
    } else merged.push([...group]);
  }

  const chunks = merged.map((group) => ({ words: group, start: group[0].start, end: group[group.length - 1].end }));
  // Each group stays up until the next one arrives, so the screen is never
  // bare in the middle of a sentence.
  return chunks.map((chunk, i) => ({ ...chunk, end: i < chunks.length - 1 ? Math.max(chunk.end, chunks[i + 1].start) : chunk.end + 0.35 }));
}

// 0:00:07.25 — the subtitle format counts in hundredths of a second.
export function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

// #RRGGBB as the subtitle format writes a colour: &HBBGGRR&.
export function assColour(hex: string, fallback = "#ffffff"): string {
  const value = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback;
  return `&H${value.slice(5, 7)}${value.slice(3, 5)}${value.slice(1, 3)}&`.toUpperCase();
}

// Roughly how wide a piece of text is, in units of the letter size, for a
// bold sans-serif. Used to keep every group on one line.
export function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === " ") width += 0.28;
    else if (/[\u0900-\u097F]/.test(ch)) width += /[\u093E-\u094F\u0900-\u0903\u0951-\u0957]/.test(ch) ? 0.22 : 0.66;
    else if (/[iljtfI.,:;!'|]/.test(ch)) width += 0.34;
    else if (/[mwMW]/.test(ch)) width += 0.92;
    else if (/[A-Z0-9]/.test(ch)) width += 0.7;
    else width += 0.6;
  }
  return width;
}

// How much of the nominal size a drawn letter takes; measured on the caption font.
const LETTER_SCALE = 0.86;

// The share of full size (in percent) at which a group fits on one line.
export function fitScale(text: string, fontSize: number, available: number): number {
  const needed = textWidth(text) * fontSize * LETTER_SCALE;
  return needed <= available ? 100 : Math.max(55, Math.floor((available / needed) * 100));
}

const fontName = (name: string, fallback: string) => name.replace(/[,{}\\]/g, " ").trim() || fallback;

// How light a colour is, from 0 (black) to 1 (white).
export function lightness(hex: string): number {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return 1;
  const channel = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

// The colours the words are drawn in. They sit on a dark band, so the text is
// kept light whatever the brand's text colour is, and the colour for the word
// being spoken must be both light enough to read and different from the text.
export function captionColours(textColor: string, accentColor: string): { text: string; accent: string } {
  const text = lightness(textColor) >= 0.6 ? textColor : "#ffffff";
  const usable = /^#[0-9a-fA-F]{6}$/.test(accentColor) && lightness(accentColor) >= 0.3 && Math.abs(lightness(accentColor) - lightness(text)) >= 0.12;
  return { text, accent: usable ? accentColor : "#ffd54a" };
}

// The subtitle file for a whole video. For each word of a group there is one
// line showing the whole group, in which the words not yet spoken are fully
// transparent: the layout never shifts, and each word appears on its beat.
export function captionsAss(opts: {
  width: number;
  height: number;
  chunks: CaptionChunk[];
  textColor: string;
  accentColor: string;
  font: string;
  hindiFont?: string;
  // The owner's circle is on screen: vertical captions move up above it.
  presenter?: boolean;
}): string {
  const { width: W, height: H } = opts;
  // Sized for a vertical phone frame; a landscape frame (a long YouTube
  // video) sizes from its height instead, with the words lower down, as on
  // regular videos.
  const landscape = W > H;
  const base = landscape ? H * 0.5625 : W;
  const size = Math.round(base * CAPTION_LAYOUT.fontSize * (landscape ? 0.95 : 1));
  const outline = Math.max(3, Math.round(base * CAPTION_LAYOUT.outline));
  const shadow = Math.max(2, Math.round(base * CAPTION_LAYOUT.shadow));
  const side = Math.round(W * CAPTION_LAYOUT.sideMargin);
  const bottom = Math.round(H * (landscape ? 0.08 : opts.presenter ? CAPTION_LAYOUT.presenterBottom : CAPTION_LAYOUT.bottomMargin));
  const colours = captionColours(opts.textColor, opts.accentColor);
  const text = assColour(colours.text);
  const accent = assColour(colours.accent);
  const font = fontName(opts.font, "Inter");
  const hindi = fontName(opts.hindiFont ?? "", "Noto Sans Devanagari");

  const lines: string[] = [];
  for (const chunk of opts.chunks) {
    const shown = chunk.words.map((w) => shownWord(w.text));
    const face = shown.some((w) => DEVANAGARI.test(w)) ? `\\fn${hindi}` : "";
    // A long group is drawn a little smaller so that it stays on one line:
    // words appear left to right in place, never scattered over two lines.
    const scale = fitScale(shown.join(" "), size, W - 2 * side);
    chunk.words.forEach((word, i) => {
      const start = word.start;
      const end = i < chunk.words.length - 1 ? chunk.words[i + 1].start : chunk.end;
      if (end - start < 0.01) return;
      const body = shown
        .map((w, j) => (j < i ? `{\\alpha&H00&\\1c${text}}${w}` : j === i ? `{\\alpha&H00&\\1c${accent}}${w}` : `{\\alpha&HFF&}${w}`))
        .join(" ");
      // The group arrives with a small pop; later words simply light up.
      const small = Math.round(scale * 0.88);
      const sizing = i === 0 ? `\\fscx${small}\\fscy${small}\\t(0,110,\\fscx${scale}\\fscy${scale})` : `\\fscx${scale}\\fscy${scale}`;
      lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Cap,,0,0,0,,{\\q2${face}${sizing}}${body}`);
    });
  }

  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    // Bold, thick dark outline, soft shadow, centred near the bottom third.
    `Style: Cap,${font},${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,-1,0,0,0,100,100,0,0,1,${outline},${shadow},2,${side},${side},${bottom},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...lines,
    "",
  ].join("\n");
}

// Everything from scenes to the finished subtitle file.
export function buildCaptions(opts: {
  width: number;
  height: number;
  scenes: CaptionScene[];
  tail?: number;
  // The pauses found in the recorded voice, when they were measured.
  silences?: Silence[];
  textColor: string;
  accentColor: string;
  font: string;
  hindiFont?: string;
  presenter?: boolean;
}): string {
  const chunks = chunkWords(timeWords(opts.scenes, opts.tail ?? 0, opts.silences ?? []));
  return captionsAss({ width: opts.width, height: opts.height, chunks, textColor: opts.textColor, accentColor: opts.accentColor, font: opts.font, hindiFont: opts.hindiFont, presenter: opts.presenter });
}
