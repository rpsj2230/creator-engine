// A pillar for a post that has none, from its own words (no AI): first the
// topic (AI and tools, or NRI life), by the subjects it names, then the
// pillar of that topic whose name shares the most words with the post, else
// the topic's main pillar. Only when the words clearly point one way; a post
// that says nothing clear keeps no pillar. Pure: tested directly.

import { categoryFor } from "./templates";

type PillarRef = { id: string; name: string; parent_id: string | null };

const AI_WORDS = ["ai", "chatgpt", "gpt", "gemini", "claude", "copilot", "llm", "llms", "agent", "agents", "agentic", "automation", "automate", "prompt", "prompts", "rag", "embedding", "embeddings", "vector", "langgraph", "model", "models", "tool", "tools", "workflow", "workflows", "chatbot", "machine", "coding", "code", "software", "app", "apps"];
const NRI_WORDS = ["nri", "nris", "singapore", "singaporean", "india", "indian", "indians", "abroad", "overseas", "expat", "expats", "visa", "pass", "relocate", "relocation", "moving", "move", "home", "family", "parents", "festival", "diwali", "hawker", "mrt", "hdb", "cpf", "rent", "salary", "job", "jobs", "career", "careers", "employer", "recruiters", "linkedin", "interview", "cost", "living", "lifestyle", "first week", "homesick", "remittance"];

const GENERIC = new Set(["with", "your", "guides", "singapore", "india", "indian", "life", "nris"]);

const words = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, " ")} `;
const hits = (text: string, list: string[]) => list.reduce((n, w) => n + (text.includes(` ${w} `) ? 1 : 0), 0);

export function guessPillar(post: { title: string; hook?: string | null; caption?: string | null; hashtags?: string[] | null }, pillars: PillarRef[]): string | null {
  const text = words([post.title, post.hook ?? "", post.caption ?? "", ...(post.hashtags ?? [])].join(" "));
  const ai = hits(text, AI_WORDS);
  const nri = hits(text, NRI_WORDS);
  if (ai === nri) return null;
  const topic = ai > nri ? "ai" : "nri";
  // The main pillars of that topic, and their sub-pillars.
  const mains = pillars.filter((p) => !p.parent_id && categoryFor(p.name) === topic);
  if (mains.length === 0) return null;
  const family = pillars.filter((p) => mains.some((m) => m.id === p.id || m.id === p.parent_id));
  let best: PillarRef | null = null;
  let bestScore = 0;
  for (const p of family.filter((f) => f.parent_id)) {
    const score = p.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      // Words every pillar of the topic shares (the topic itself) do not choose between them.
      .filter((w) => w.length >= 4 && !GENERIC.has(w))
      .reduce((n, w) => n + (text.includes(` ${w}`) ? 1 : 0), 0);
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best?.id ?? mains[0].id;
}
