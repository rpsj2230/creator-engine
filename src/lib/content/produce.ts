import type { GatewayResult } from "@/lib/ai/gateway";
import {
  decide,
  extractJson,
  MAX_ATTEMPTS,
  parseBrandCheck,
  parseCriticReview,
  parseFactCheck,
  RUBRIC,
  type CriticReview,
} from "./quality";

export type Draft = { hook: string; script: string; caption: string; hashtags: string[]; mediaIds: string[] };
export type MediaItem = { id: string; kind: string; title: string; description: string | null; tags: string[] };
export type Brief = {
  title: string;
  pillar: string;
  format: string;
  language: string;
  angle: string | null;
  sources: { title: string; url: string; date: string | null }[];
  campaign?: { name: string; brief: string | null; objective: string | null } | null;
  media?: MediaItem[];
};
export type ReviewRecord = {
  attempt: number;
  reviewer: "critic" | "fact_checker" | "brand_editor";
  model: string;
  score: number | null;
  breakdown: Record<string, number>;
  issues: string[];
  blocking: boolean;
};
export type ProduceResult =
  | { ok: true; outcome: "eligible" | "revise" | "reject"; draft: Draft; drafts: Draft[]; score: number; blocking: boolean; attempts: number; reviews: ReviewRecord[]; summary: string }
  | { ok: false; stage: string; detail: string; drafts: Draft[]; reviews: ReviewRecord[] };

export type RunAgent = (request: { agentKey: string; task: string; input: string; excludeFamilies?: string[]; maxTokens?: number }) => Promise<GatewayResult>;

const rubricText = (Object.keys(RUBRIC) as (keyof typeof RUBRIC)[]).map((k) => `"${k}" (0-${RUBRIC[k].max}, ${RUBRIC[k].label})`).join(", ");

function briefText(brief: Brief) {
  const sources = brief.sources.length
    ? brief.sources.map((s) => `- ${s.title} | ${s.url}${s.date ? ` | ${s.date}` : ""}`).join("\n")
    : "None supplied. Make no factual claims that would need a source; keep to explanation and the owner's recorded experience.";
  const campaign = brief.campaign
    ? `Campaign: ${brief.campaign.name}\n${brief.campaign.objective ? `Campaign objective: ${brief.campaign.objective}\n` : ""}${brief.campaign.brief ? `Campaign brief: ${brief.campaign.brief}\n` : ""}`
    : "";
  const media = brief.media && brief.media.length
    ? `Media available from the owner's library (you may use some; refer to them only by these ids):\n${brief.media
        .map((m) => `- id ${m.id} | ${m.kind} | ${m.title}${m.description ? ` | ${m.description}` : ""}${m.tags.length ? ` | tags: ${m.tags.join(", ")}` : ""}`)
        .join("\n")}`
    : "No owner media is attached to this campaign. Do not describe any photo or video of the owner.";
  return `Topic: ${brief.title}\nPillar: ${brief.pillar}\nFormat: ${brief.format}\nLanguage: ${brief.language}\n${brief.angle ? `Angle: ${brief.angle}\n` : ""}${campaign}Sources:\n${sources}\n${media}`;
}

export function parseDraft(text: string): Draft | null {
  const data = extractJson(text);
  if (!data || typeof data.script !== "string" || data.script.trim() === "") return null;
  return {
    hook: typeof data.hook === "string" ? data.hook.trim() : "",
    script: data.script.trim(),
    caption: typeof data.caption === "string" ? data.caption.trim() : "",
    hashtags: Array.isArray(data.hashtags) ? data.hashtags.filter((h): h is string => typeof h === "string").map((h) => h.replace(/^#/, "").trim()).filter(Boolean).slice(0, 15) : [],
    mediaIds: Array.isArray(data.media) ? data.media.filter((m): m is string => typeof m === "string").slice(0, 10) : [],
  };
}

const draftText = (d: Draft) => `HOOK: ${d.hook}\n\nSCRIPT:\n${d.script}\n\nCAPTION:\n${d.caption}\n\nHASHTAGS: ${d.hashtags.map((h) => `#${h}`).join(" ")}`;

// Write, review independently, revise: at most three attempts. The agent
// runner is passed in so this logic can be tested without any AI provider.
export async function produceContent(brief: Brief, run: RunAgent): Promise<ProduceResult> {
  const drafts: Draft[] = [];
  const reviews: ReviewRecord[] = [];
  let feedback = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const writer = await run({
      agentKey: "scriptwriter",
      task: attempt === 1 ? "write_script" : "revise_script",
      maxTokens: 1800,
      input:
        `${briefText(brief)}\n\n` +
        (drafts.length > 0 ? `Previous draft:\n${draftText(drafts[drafts.length - 1])}\n\nFix every one of these review points:\n${feedback}\n\n` : "") +
        'Reply with only a JSON object: {"hook": string, "script": string, "caption": string, "hashtags": string[], "media": string[]}. "media" lists the ids of the library items you used, chosen only from the list provided; use an empty list if none fit.',
    });
    if (!writer.ok) return { ok: false, stage: "scriptwriter", detail: writer.detail, drafts, reviews };
    const draft = parseDraft(writer.text);
    if (!draft) return { ok: false, stage: "scriptwriter", detail: "The scriptwriter's reply was not usable.", drafts, reviews };
    drafts.push(draft);

    const material = `${briefText(brief)}\n\nContent to review:\n${draftText(draft)}`;
    // Reviewers run on a different model family from the writer.
    const independent = { excludeFamilies: writer.family === "unknown" ? [] : [writer.family], maxTokens: 1200 };

    const criticRun = await run({
      agentKey: "critic",
      task: "critique",
      ...independent,
      input: `${material}\n\nScore each dimension honestly. Reply with only a JSON object: {"scores": {${rubricText}}, "issues": string[], "critical": {"factual_error": boolean, "fabricated_experience": boolean, "copyright_risk": boolean, "policy_violation": boolean}}.`,
    });
    if (!criticRun.ok) return { ok: false, stage: "critic", detail: criticRun.detail, drafts, reviews };
    const critic: CriticReview | null = parseCriticReview(criticRun.text);
    if (!critic) return { ok: false, stage: "critic", detail: "The critic's reply was not usable.", drafts, reviews };
    reviews.push({ attempt, reviewer: "critic", model: criticRun.model, score: critic.score, breakdown: critic.breakdown, issues: [...critic.issues, ...critic.critical.map((c) => `Critical: ${c.replace(/_/g, " ")}`)], blocking: critic.critical.length > 0 });

    const factRun = await run({
      agentKey: "fact_checker",
      task: "fact_check",
      ...independent,
      input: `${material}\n\nList every important factual claim and check it against the sources above only. Reply with only a JSON object: {"claims": [{"claim": string, "status": "supported" | "unsupported" | "outdated", "source": string}]}.`,
    });
    if (!factRun.ok) return { ok: false, stage: "fact_checker", detail: factRun.detail, drafts, reviews };
    const facts = parseFactCheck(factRun.text);
    if (!facts) return { ok: false, stage: "fact_checker", detail: "The fact checker's reply was not usable.", drafts, reviews };
    reviews.push({ attempt, reviewer: "fact_checker", model: factRun.model, score: null, breakdown: {}, issues: facts.unsupported, blocking: facts.blocking });

    const brandRun = await run({
      agentKey: "brand_editor",
      task: "brand_check",
      maxTokens: 800,
      input: `${material}\n\nReply with only a JSON object: {"deviations": [{"issue": string, "blocking": boolean}]}. Use an empty list if the content fits the brand.`,
    });
    if (!brandRun.ok) return { ok: false, stage: "brand_editor", detail: brandRun.detail, drafts, reviews };
    const brand = parseBrandCheck(brandRun.text);
    if (!brand) return { ok: false, stage: "brand_editor", detail: "The brand editor's reply was not usable.", drafts, reviews };
    reviews.push({ attempt, reviewer: "brand_editor", model: brandRun.model, score: null, breakdown: {}, issues: brand.deviations, blocking: brand.blocking });

    const blocking = critic.critical.length > 0 || facts.blocking || brand.blocking;
    const outcome = decide(critic.score, blocking, attempt);
    const points = [...critic.issues, ...critic.critical.map((c) => `Critical problem: ${c.replace(/_/g, " ")}`), ...facts.unsupported.map((c) => `Unsupported claim: ${c}`), ...brand.deviations.map((d) => `Brand deviation: ${d}`)];
    if (outcome === "eligible" || attempt === MAX_ATTEMPTS) {
      return {
        ok: true,
        outcome,
        draft,
        drafts,
        score: critic.score,
        blocking,
        attempts: attempt,
        reviews,
        summary: `Score ${critic.score}/100 after ${attempt} attempt${attempt === 1 ? "" : "s"}.${points.length ? ` Open points: ${points.join("; ")}` : ""}`.slice(0, 1500),
      };
    }
    feedback = points.map((p) => `- ${p}`).join("\n") || "- Raise the overall quality: stronger hook, more specific value, more natural voice.";
  }
  throw new Error("unreachable");
}
