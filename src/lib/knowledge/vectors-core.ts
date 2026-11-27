// Meaning search for Personal knowledge: settings and small helpers. Pure.

export const VECTOR_SETTING_ACTION = "brand.knowledge_vectors";
// "auto": switches on by itself at this many confirmed facts.
export const VECTOR_AUTO_AT = 2000;
export const VECTOR_DIMENSIONS = 1024;
export type VectorMode = "auto" | "on" | "off";

export function parseVectorMode(raw: unknown): VectorMode {
  const mode = (raw as { mode?: unknown } | null)?.mode;
  return mode === "on" || mode === "off" ? mode : "auto";
}

// Whether meaning search is in use for a brand with this many facts.
export function vectorsActive(mode: VectorMode, facts: number): boolean {
  return mode === "on" || (mode === "auto" && facts >= VECTOR_AUTO_AT);
}

// Embedding models tried on NVIDIA NIM, best first; all give (or are asked
// for) 1024 numbers. The first that answers is used.
export const EMBEDDING_MODELS: { id: string; dimensions?: number }[] = [
  { id: "nvidia/llama-3.2-nv-embedqa-1b-v2", dimensions: 1024 },
  { id: "nvidia/nv-embedqa-e5-v5" },
  { id: "baai/bge-m3" },
];

// The text a fact is fingerprinted from.
export const factText = (f: { title: string; body: string }) => `${f.title}\n${f.body}`.slice(0, 2000);

// A vector as Postgres takes it ("[0.1,0.2,...]").
export const toPgVector = (values: number[]) => `[${values.map((v) => (Number.isFinite(v) ? Number(v.toFixed(6)) : 0)).join(",")}]`;
