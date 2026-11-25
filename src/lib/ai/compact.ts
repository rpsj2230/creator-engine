// Smaller requests for free and local models. Every request normally carries
// the whole brand memory (about 25,000 to 32,000 tokens): the Brand
// Constitution, pillars, word and visual rules, Personal knowledge, and in the
// brief two full example posts. Free plans cap the tokens a minute or a day
// (one such request can use up a Groq or Cerebras minute on its own), and a
// model on a laptop or the video worker reads that much slowly. For those
// providers the same request is sent in short form: each Constitution
// section cut to its opening, the most relevant facts only, one example post.
// Claude and other large-plan providers get the full request. Pure.

const SMALL = /groq|cerebras|ollama|lm ?studio|local|trycloudflare|ngrok|localhost|127\.0\.0\.1/i;

export function needsCompact(provider: { name: string; base_url: string }): boolean {
  return SMALL.test(provider.name) || SMALL.test(provider.base_url);
}

const SECTION_CHARS = 700;
const FACT_LINES = 20;

// The brand memory (system message) in short form, at most `max` characters.
export function compactContext(text: string, max = 12_000): string {
  const blocks = text.split(/\n\n(?=#{1,3} )/);
  const out: string[] = [];
  let inKnowledge = false;
  for (const block of blocks) {
    if (/^## /.test(block)) inKnowledge = /personal knowledge/i.test(block);
    if (/^### /.test(block)) {
      // A Constitution section: its heading and opening.
      out.push(block.length > SECTION_CHARS ? `${block.slice(0, SECTION_CHARS).replace(/\s+\S*$/, "")} …` : block);
      continue;
    }
    if (inKnowledge && /^## /.test(block)) {
      const lines = block.split("\n");
      out.push([...lines.slice(0, FACT_LINES + 2), lines.length > FACT_LINES + 2 ? `(${lines.length - FACT_LINES - 2} more facts left out; use only the facts above)` : ""].filter(Boolean).join("\n"));
      continue;
    }
    out.push(block);
  }
  const joined = out.join("\n\n");
  return joined.length > max ? `${joined.slice(0, max).replace(/\s+\S*$/, "")} …` : joined;
}

// Where the example posts end: the next part of the brief after them.
const AFTER_EXAMPLES = ["\n\nLessons from this brand", "\n\nBrand voice (from the Brand Kit)", "\n\nQuality rules:"];
function examplesEnd(text: string, from: number): number {
  const found = AFTER_EXAMPLES.map((m) => text.indexOf(m, from)).filter((i) => i >= 0);
  return found.length ? Math.min(...found) : -1;
}

// The request itself in short form: of the example posts, only the first;
// if it is still long, none. The end of the request (the reply format) is
// always kept.
export function compactInput(text: string, max = 14_000): string {
  let out = text;
  const second = out.indexOf("\nReference 2:\n");
  if (second >= 0) {
    const end = examplesEnd(out, second);
    if (end > second) out = out.slice(0, second) + out.slice(end);
  }
  if (out.length > max) {
    const start = out.search(/\n(?:Style references[^\n]*:)\n/);
    const end = start >= 0 ? examplesEnd(out, start) : -1;
    if (start >= 0 && end > start) out = out.slice(0, start) + out.slice(end);
  }
  if (out.length <= max) return out;
  const head = Math.floor(max * 0.45);
  return `${out.slice(0, head)}\n…\n${out.slice(out.length - (max - head))}`;
}
