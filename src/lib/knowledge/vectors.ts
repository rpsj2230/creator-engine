import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { columnReady } from "@/lib/guard";
import { EMBEDDING_MODELS, factText, parseVectorMode, toPgVector, VECTOR_DIMENSIONS, VECTOR_SETTING_ACTION, vectorsActive, type VectorMode } from "./vectors-core";

type Embedder = { baseUrl: string; apiKey: string; model: { id: string; dimensions?: number } };

export async function readVectorMode(db: SupabaseClient, brandId: string): Promise<VectorMode> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", VECTOR_SETTING_ACTION).order("id", { ascending: false }).limit(1);
  return parseVectorMode((data?.[0] as { details?: unknown } | undefined)?.details ?? null);
}

// Whether the database step (migration 0032) has been run.
export const vectorsInstalled = (db: SupabaseClient) => columnReady(db, "personal_knowledge", "embedding");

// The NVIDIA NIM account of the brand's owner, when it may receive personal
// knowledge; the embedding model that answered last is remembered.
let chosenModel: string | null = null;
async function embedder(admin: SupabaseClient, ownerId: string): Promise<Embedder | null> {
  const { data: providers } = await admin.from("ai_providers").select("id, base_url, enabled, allow_personal_data").eq("owner_id", ownerId);
  const nim = ((providers ?? []) as { id: string; base_url: string; enabled: boolean; allow_personal_data: boolean }[]).find((p) => p.enabled && p.allow_personal_data && /nvidia\.com/i.test(p.base_url));
  if (!nim) return null;
  const { data: secret } = await admin.rpc("get_ai_provider_secret", { p_provider: nim.id });
  if (!secret) return null;
  const model = EMBEDDING_MODELS.find((m) => m.id === chosenModel) ?? EMBEDDING_MODELS[0];
  return { baseUrl: nim.base_url.replace(/\/+$/, ""), apiKey: secret as string, model };
}

async function callEmbeddings(e: Embedder, texts: string[], kind: "passage" | "query"): Promise<number[][]> {
  const tryModel = async (model: { id: string; dimensions?: number }) => {
    const res = await fetch(`${e.baseUrl}/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${e.apiKey}` },
      body: JSON.stringify({ model: model.id, input: texts, input_type: kind, encoding_format: "float", truncate: "END", ...(model.dimensions ? { dimensions: model.dimensions } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json().catch(() => ({}))) as { data?: { embedding?: number[]; index?: number }[]; error?: unknown; detail?: unknown };
    if (!res.ok || !Array.isArray(data.data)) throw new Error(`HTTP ${res.status}`);
    const rows = [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding ?? []);
    if (rows.some((r) => r.length !== VECTOR_DIMENSIONS)) throw new Error(`expected ${VECTOR_DIMENSIONS} numbers`);
    return rows;
  };
  const order = [e.model, ...EMBEDDING_MODELS.filter((m) => m.id !== e.model.id)];
  let last = "no model";
  for (const model of order) {
    try {
      const rows = await tryModel(model);
      chosenModel = model.id;
      return rows;
    } catch (error) {
      last = `${model.id}: ${error instanceof Error ? error.message : "failed"}`;
    }
  }
  throw new Error(`No embedding model answered (${last}).`);
}

// Makes fingerprints for facts that have none, or were edited since, a batch
// at a time until `deadline`. Only for brands where meaning search is in use.
export async function embedFacts(admin: SupabaseClient, opts: { deadline: number; brandIds?: string[]; force?: boolean }): Promise<{ embedded: number; note: string }> {
  if (!(await vectorsInstalled(admin))) return { embedded: 0, note: "The database step (migration 0032) has not been run yet." };
  const { data: brands } = await admin.from("brands").select("id, created_by");
  let embedded = 0;
  let note = "";
  for (const brand of (brands ?? []) as { id: string; created_by: string }[]) {
    if (opts.brandIds && !opts.brandIds.includes(brand.id)) continue;
    const { count } = await admin.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).eq("verified", true);
    if (!opts.force && !vectorsActive(await readVectorMode(admin, brand.id), count ?? 0)) continue;
    const e = await embedder(admin, brand.created_by);
    if (!e) {
      note = "No NVIDIA NIM account that may receive personal knowledge is switched on.";
      continue;
    }
    while (Date.now() + 20_000 < opts.deadline) {
      // Facts with no fingerprint: new ones, and edited ones (their fingerprint is cleared when the words change).
      const { data } = await admin.from("personal_knowledge").select("id, title, body").eq("brand_id", brand.id).eq("verified", true).is("embedded_at", null).limit(64);
      const facts = (data ?? []) as { id: string; title: string; body: string }[];
      if (facts.length === 0) break;
      let vectors: number[][];
      try {
        vectors = await callEmbeddings(e, facts.map(factText), "passage");
      } catch (error) {
        note = error instanceof Error ? error.message : "Embedding failed.";
        break;
      }
      const at = new Date().toISOString();
      for (const [i, fact] of facts.entries()) {
        await admin.from("personal_knowledge").update({ embedding: toPgVector(vectors[i]), embedded_at: at }).eq("id", fact.id);
        embedded += 1;
      }
    }
  }
  return { embedded, note };
}

// The facts closest in meaning to what a post is about. Empty when meaning
// search is not in use or not installed. Query fingerprints are remembered
// for the life of the server, as the same post asks several times.
const queryCache = new Map<string, number[]>();
export async function similarFacts<T>(admin: SupabaseClient, brandId: string, ownerId: string | null, focus: string, count = 60): Promise<T[]> {
  if (!(await vectorsInstalled(admin))) return [];
  let vector = queryCache.get(focus);
  if (!vector) {
    const owner = ownerId ?? ((await admin.from("brands").select("created_by").eq("id", brandId).maybeSingle()).data as { created_by?: string } | null)?.created_by;
    const e = owner ? await embedder(admin, owner) : null;
    if (!e) return [];
    try {
      vector = (await callEmbeddings(e, [focus.slice(0, 2000)], "query"))[0];
    } catch {
      return [];
    }
    if (queryCache.size > 500) queryCache.clear();
    queryCache.set(focus, vector);
  }
  const { data, error } = await admin.rpc("match_personal_knowledge", { p_brand: brandId, p_embedding: toPgVector(vector), p_count: count });
  return error ? [] : ((data ?? []) as T[]);
}
