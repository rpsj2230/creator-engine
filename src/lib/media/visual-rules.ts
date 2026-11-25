// The owner's permanent rules for what may never appear in the brand's
// visuals (Brand Kit → Visual rules). Two parts:
// - the rules in the owner's own words, given to every agent that plans or
//   describes visuals;
// - the words that mark a visual as not allowed, checked against what each
//   stock clip and photo is described as (its tags, title and page address)
//   and against every search and picture prompt.
// A scene whose visual cannot be found within the rules falls back to a
// neutral search, then to an explainer board or the plain background.
// Pure: the rules are tested directly.

export const VISUAL_TERMS_MAX = 80;

// Neutral searches used in place of one that touches a blocked subject.
export const NEUTRAL_QUERIES = ["modern office laptop", "city skyline", "technology workspace", "business people meeting", "smartphone hands"];

// What an AI picture shows instead, and the tone every AI picture keeps.
export const NEUTRAL_PICTURE = "Neutral, professional, culturally neutral scene: generic people, a modern workplace, technology, everyday lifestyle or a city street.";

const norm = (text: string) => ` ${text.toLowerCase().replace(/[_/\\.,;:()[\]{}"'“”‘’!?+|#-]+/g, " ").replace(/\s+/g, " ").trim()} `;

// The blocked words as a clean list (one per line or comma-separated).
export function visualTerms(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/[\n,;]+/) : [];
  const out: string[] = [];
  for (const item of list) {
    const term = norm(item).trim();
    if (term.length >= 2 && !out.includes(term)) out.push(term);
  }
  return out.slice(0, VISUAL_TERMS_MAX);
}

// The first blocked word in a text, as a whole word or phrase (plurals
// included: "mosque" also stops "mosques"), or null.
export function blockedTerm(text: string | null | undefined, terms: string[]): string | null {
  if (!text || terms.length === 0) return null;
  const hay = norm(text);
  for (const term of terms) {
    if (hay.includes(` ${term} `) || hay.includes(` ${term}s `) || hay.includes(` ${term}es `)) return term;
  }
  return null;
}

// Stock results (or library files) whose description touches none of the
// blocked words. One with no description at all is kept: the search that
// found it was already checked.
export function allowedVisuals<T extends { about?: string | null }>(items: T[], terms: string[]): T[] {
  if (terms.length === 0) return items;
  return items.filter((item) => !blockedTerm(item.about ?? "", terms));
}

// A search for a scene, or a neutral one when it touches a blocked word.
export function safeQuery(query: string, terms: string[], index = 0): string {
  return blockedTerm(query, terms) ? NEUTRAL_QUERIES[Math.abs(index) % NEUTRAL_QUERIES.length] : query;
}

// The prompt for an AI picture: a neutral scene in place of one that touches
// a blocked word (the blocked words themselves are never written into an
// image prompt, as naming a subject tends to draw it), with the neutral tone.
export function safePicturePrompt(prompt: string, terms: string[]): string {
  const base = blockedTerm(prompt, terms) ? "People working with laptops and phones in a bright modern office" : prompt;
  return terms.length > 0 ? `${base}. ${NEUTRAL_PICTURE}` : base;
}

// The rules as given to agents that plan or describe visuals.
export function visualRulesText(rules: string, terms: string[]): string {
  const own = rules.replace(/\s+\n/g, "\n").trim();
  if (!own && terms.length === 0) return "";
  return [
    "STRICT VISUAL RULES (the owner's permanent rules; they override everything else):",
    own,
    terms.length ? `Never plan, search for, describe or suggest a visual involving: ${terms.join(", ")}.` : "",
    "When an allowed visual cannot be found, use a neutral illustration, an explainer board or a diagram instead.",
  ]
    .filter(Boolean)
    .join("\n");
}
