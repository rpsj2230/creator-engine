// The 100-point framework. Weights are the maximum for each dimension.
export const RUBRIC = {
  originality: { label: "Originality", max: 20 },
  hook: { label: "Hook and engagement", max: 15 },
  audience_value: { label: "Audience value", max: 20 },
  accuracy: { label: "Accuracy and evidence", max: 15 },
  natural_voice: { label: "Natural, human communication", max: 15 },
  brand_alignment: { label: "Brand alignment", max: 10 },
  platform_fit: { label: "Platform suitability", max: 5 },
} as const;
export type RubricKey = keyof typeof RUBRIC;

export const CRITICAL_FLAGS = ["factual_error", "fabricated_experience", "copyright_risk", "policy_violation"] as const;
export type CriticalFlag = (typeof CRITICAL_FLAGS)[number];

export const APPROVAL_THRESHOLD = 85;
export const REJECT_BELOW = 70;
export const MAX_ATTEMPTS = 3;

export type Outcome = "eligible" | "revise" | "reject";

// Pulls the first JSON object out of a model reply, which may be wrapped in
// prose or a code fence. Returns null when there is none.
export function extractJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(text.slice(start, i + 1));
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export type CriticReview = {
  breakdown: Record<RubricKey, number>;
  score: number;
  issues: string[];
  critical: CriticalFlag[];
};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim()) : [];

// Reads the critic's reply. Each dimension is clamped to its maximum and a
// missing dimension counts as zero, so a malformed or generous reply can
// never inflate the total.
export function parseCriticReview(text: string): CriticReview | null {
  const data = extractJson(text);
  if (!data || typeof data.scores !== "object" || data.scores === null) return null;
  const scores = data.scores as Record<string, unknown>;
  const breakdown = {} as Record<RubricKey, number>;
  for (const key of Object.keys(RUBRIC) as RubricKey[]) {
    const raw = Number(scores[key]);
    breakdown[key] = Number.isFinite(raw) ? Math.min(RUBRIC[key].max, Math.max(0, Math.round(raw))) : 0;
  }
  const flags = (data.critical ?? {}) as Record<string, unknown>;
  return {
    breakdown,
    score: Object.values(breakdown).reduce((sum, v) => sum + v, 0),
    issues: strings(data.issues),
    critical: CRITICAL_FLAGS.filter((flag) => flags[flag] === true),
  };
}

export type FactCheck = { unsupported: string[]; blocking: boolean };

// A claim passes when the sources back it, or when it is well-established
// general knowledge (how a technology works, a definition) that carries no
// specific number, price, date, rule or quote. Explainers have no sources,
// and treating "RAG looks up documents first" as unsupported blocked good
// posts and paid for rewrites that could never pass.
const PASSES = /^(supported|common[\s_-]?knowledge|general[\s_-]?knowledge|well[\s_-]?established)$/i;

export function parseFactCheck(text: string): FactCheck | null {
  const data = extractJson(text);
  if (!data || !Array.isArray(data.claims)) return null;
  const unsupported = data.claims
    .filter((c): c is { claim: string; status: string } => typeof c === "object" && c !== null && typeof (c as { claim?: unknown }).claim === "string")
    .filter((c) => !PASSES.test(String(c.status ?? "").trim()))
    .map((c) => `${c.claim} (${String(c.status ?? "unverified").toLowerCase()})`);
  // Any important claim that is not supported blocks approval.
  return { unsupported, blocking: unsupported.length > 0 };
}

export type BrandCheck = { deviations: string[]; blocking: boolean };

export function parseBrandCheck(text: string): BrandCheck | null {
  const data = extractJson(text);
  if (!data || !Array.isArray(data.deviations)) return null;
  const items = data.deviations.filter((d): d is { issue: string; blocking?: boolean } => typeof d === "object" && d !== null && typeof (d as { issue?: unknown }).issue === "string");
  return { deviations: items.map((d) => d.issue), blocking: items.some((d) => d.blocking === true) };
}

// Critical problems reject regardless of score; otherwise the thresholds
// decide. The final attempt cannot be revised again.
export function decide(score: number, blocking: boolean, attempt: number): Outcome {
  if (!blocking && score >= APPROVAL_THRESHOLD) return "eligible";
  if (attempt >= MAX_ATTEMPTS) return blocking || score < REJECT_BELOW ? "reject" : "revise";
  return "revise";
}
