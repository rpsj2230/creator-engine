// Hindi versions of the best English posts: a set number a week (2 by
// default, Settings → Hindi videos), each adapted (not translated word for
// word) into natural spoken Hindi in Devanagari, keeping the English words
// people actually say. Pure: the rules are tested directly.

export const HINDI_SETTING_ACTION = "brand.hindi_versions";
export const HINDI_VERSION_ACTION = "content.hindi_version";
export const HINDI_DEFAULT_PER_WEEK = 2;

export function parseHindiPerWeek(raw: unknown): number {
  const n = Number((raw as { perWeek?: unknown } | null)?.perWeek);
  return Number.isInteger(n) && n >= 0 && n <= 7 ? n : HINDI_DEFAULT_PER_WEEK;
}

export const isHindiPost = (post: { language?: string | null; title?: string | null }): boolean => /hindi|^hi$/i.test(post.language ?? "") || /[ऀ-ॿ]/.test(post.title ?? "");

// Whether a new Hindi version is due: fewer than the weekly number in the
// last seven days, and evenly spaced (2 a week: at most one every 3.5 days).
export function hindiDue(perWeek: number, madeAt: Date[], now: Date): boolean {
  if (perWeek <= 0) return false;
  const week = now.getTime() - 7 * 86_400_000;
  const recent = madeAt.filter((d) => d.getTime() > week);
  if (recent.length >= perWeek) return false;
  const last = Math.max(0, ...recent.map((d) => d.getTime()));
  return last === 0 || now.getTime() - last >= ((7 / perWeek) * 86_400_000) * 0.9;
}

// The writer's instruction for the Hindi version, with the English original.
export function hindiNote(source: { title: string; hook: string | null; script: string | null; caption: string | null }): string {
  return [
    "Write a Hindi version of the English post below, for Hindi-speaking viewers in India and abroad.",
    "- Write in Devanagari, in natural spoken Hindi: adapt it the way a person would say it, not word for word.",
    "- Keep the English words people really say (AI agent, prompt, app, visa, salary, EMI), but write them in Devanagari as they sound (एआई एजेंट, प्रॉम्प्ट, ऐप, वीज़ा, सैलरी, ईएमआई), so the Hindi voice says them correctly. Say “एआई एजेंट”, never “चैटबॉट”.",
    "- Keep the same facts, numbers and steps, and add none. Keep the hook idea, the structure and the call to action.",
    '- Give the post a short Hindi title (Devanagari) in the "title" field.',
    "- Hashtags: a mix of Hindi and English.",
    "",
    "English post:",
    `TITLE: ${source.title}`,
    source.hook ? `HOOK: ${source.hook}` : "",
    `SCRIPT:\n${source.script ?? ""}`,
    source.caption ? `CAPTION:\n${source.caption}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 6000);
}
