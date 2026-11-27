// The feedback loop: what the brand's own history teaches the next draft.
// Deterministic and model-free, so the system improves with use regardless of
// which model is writing:
//   - the best approved posts become the style references,
//   - problems that keep recurring in reviews become explicit "avoid" lessons,
//   - the owner's own rejection reasons are carried forward.

export type PastPost = { script: string; quality_score: number | null; approved_at: string | null };
export type PastReview = { reviewer: string; issues: string[] };
export type Lessons = { styleExamples: string[]; lessons: string[] };

// The system's own stock rejection text; it says nothing about the owner's taste.
const SYSTEM_REJECTION = /did not pass quality review/i;

// Groups issues that differ only by numbers or punctuation.
export function normalizeIssue(text: string): string {
  return text
    .toLowerCase()
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/[“”"'`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;:,!]+$/g, "");
}

// Problems that came up at least `min` times in recent reviews, most frequent first.
export function recurringIssues(reviews: PastReview[], limit = 5, min = 2): string[] {
  const seen = new Map<string, { count: number; text: string; order: number }>();
  let order = 0;
  for (const review of reviews) {
    for (const issue of review.issues ?? []) {
      if (typeof issue !== "string" || issue.trim().length < 8) continue;
      const key = normalizeIssue(issue);
      const entry = seen.get(key);
      if (entry) entry.count += 1;
      else seen.set(key, { count: 1, text: issue.trim(), order: order++ });
    }
  }
  return [...seen.values()]
    .filter((e) => e.count >= min)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, limit)
    .map((e) => e.text);
}

// The approved posts that best represent the brand: highest quality score first,
// then the most recently approved.
export function bestExamples(posts: PastPost[], count = 2, maxChars = 900): string[] {
  return posts
    .filter((p) => typeof p.script === "string" && p.script.trim().length > 0)
    .map((p, index) => ({ p, index }))
    .sort((a, b) => (b.p.quality_score ?? 0) - (a.p.quality_score ?? 0) || (b.p.approved_at ?? "").localeCompare(a.p.approved_at ?? "") || a.index - b.index)
    .slice(0, count)
    .map(({ p }) => p.script.trim().slice(0, maxChars));
}

export function learn(input: { approved: PastPost[]; reviews: PastReview[]; rejections: (string | null)[] }): Lessons {
  const ownerReasons = [
    ...new Set(
      input.rejections
        .filter((r): r is string => typeof r === "string" && r.trim().length > 3 && !SYSTEM_REJECTION.test(r))
        .map((r) => r.trim().slice(0, 240)),
    ),
  ].slice(0, 3);
  return {
    styleExamples: bestExamples(input.approved),
    lessons: [
      ...recurringIssues(input.reviews).map((issue) => `A recurring problem in past drafts: ${issue}`),
      ...ownerReasons.map((reason) => `The owner rejected a past draft because: ${reason}`),
    ],
  };
}
