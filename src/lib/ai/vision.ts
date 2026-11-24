import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { chat } from "./openai-compatible";
import { anthropicChat } from "./anthropic";
import { isAnthropic } from "./anthropic-core";
import type { ChatMessage } from "./types";
import { isPermanentFailure, isVisionModel, orderCandidates, parseVisionReply, visionPrompt, type MediaDescription } from "./vision-core";

type ModelRow = { model_id: string; tier: string; enabled: boolean; priority?: number | null; ai_providers: { id: string; name: string; base_url: string; enabled?: boolean | null } };

export type VisionHint = { prefer?: string | null; skip?: string[] };
export type VisionOutcome =
  | ({ ok: true; model: string; failed: string[] } & MediaDescription)
  // `failed` lists models that will not work here, so the caller can skip them next time.
  | { ok: false; reason: string; failed: string[]; tried: number };

// The most models tried for one image, and the time allowed for each.
const MAX_ATTEMPTS = 10;
const PER_MODEL_MS = 40_000;
// Some models that can see also "think" first, and the thinking counts towards
// the limit: a small limit is used up before any answer is written.
const VISION_MAX_TOKENS = 1500;

// Asks the owner's enabled models that can see to describe an image. Every one
// is tried in turn — across all providers — until one answers, so a model that
// is missing, busy, out of free quota, or turns out not to accept images never
// stops the work. The caller passes back what it learnt (`hint`): the model
// that worked last time goes first, and models that cannot work are skipped.
export async function describeImage(opts: { ownerId: string; brandId: string; dataUrl: string; kind: "image" | "video"; filename: string; hint?: VisionHint }): Promise<VisionOutcome> {
  const admin = createAdminClient();
  const [{ data: brand }, { data: pillars }, { data: models }] = await Promise.all([
    admin.from("brands").select("name, ai_paused").eq("id", opts.brandId).maybeSingle(),
    admin.from("content_pillars").select("name").eq("brand_id", opts.brandId).limit(12),
    admin.from("ai_models").select("*, ai_providers!inner(id, name, base_url, enabled, owner_id)").eq("ai_providers.owner_id", opts.ownerId).eq("enabled", true),
  ]);
  if (brand?.ai_paused) return { ok: false, reason: "AI work is paused for this brand.", failed: [], tried: 0 };

  const rows = ((models ?? []) as unknown as ModelRow[]).filter((m) => m.ai_providers?.enabled !== false);
  const candidates = orderCandidates(
    rows.map((m) => ({ modelId: m.model_id, providerId: m.ai_providers.id, strong: m.tier === "strong", priority: m.priority ?? 100, row: m })),
    opts.hint,
  ).slice(0, MAX_ATTEMPTS);
  if (candidates.length === 0) {
    return {
      ok: false,
      failed: [],
      tried: 0,
      reason: (opts.hint?.skip?.length ?? 0) > 0
        ? "None of your enabled models that can look at images is working right now. In AI Gateway, press Sync models on each provider and enable another model with “vision” in its name."
        : "None of your enabled AI models can look at images. In AI Gateway, enable one whose name includes “vision” (or a Gemini, Llama 3.2 Vision, Llama 4, Qwen-VL or Pixtral model).",
    };
  }

  const prompt = visionPrompt({ kind: opts.kind, filename: opts.filename, brandName: brand?.name ?? "the brand", pillars: (pillars ?? []).map((p) => String(p.name)) });
  const secrets = new Map<string, string | null>();
  const failed: string[] = [];
  const notes: string[] = [];
  for (const candidate of candidates) {
    const model = candidate.row;
    try {
      if (!secrets.has(model.ai_providers.id)) {
        const { data: secret } = await admin.rpc("get_ai_provider_secret", { p_provider: model.ai_providers.id });
        secrets.set(model.ai_providers.id, (secret as string | null) ?? null);
      }
      const secret = secrets.get(model.ai_providers.id);
      if (!secret) {
        notes.push(`${model.ai_providers.name}: no API key saved`);
        continue;
      }
      const ask: ChatMessage[] = [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: opts.dataUrl } }] }];
      const result = isAnthropic(model.ai_providers.base_url)
        ? await anthropicChat(secret, model.model_id, ask, { timeoutMs: PER_MODEL_MS })
        : await chat(model.ai_providers.base_url, secret, model.model_id, ask, { temperature: 0.2, maxTokens: VISION_MAX_TOKENS, timeoutMs: PER_MODEL_MS });
      const parsed = parseVisionReply(result.text);
      if (parsed) return { ok: true, model: model.model_id, failed, ...parsed };
      notes.push(`${model.model_id}: no usable description`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "failed";
      if (isPermanentFailure(message)) failed.push(model.model_id);
      notes.push(`${model.model_id}: ${message.replace(/\s+/g, " ").slice(0, 70)}`);
    }
  }
  return { ok: false, failed, tried: candidates.length, reason: `Tried ${candidates.length} model${candidates.length === 1 ? "" : "s"} that can look at images and none answered (${notes.slice(0, 3).join("; ")}${notes.length > 3 ? "; …" : ""}).` };
}

// The owner's models by whether they can look at images and are switched on.
export async function visionModels(ownerId: string): Promise<{ on: string[]; off: string[] }> {
  const admin = createAdminClient();
  const { data } = await admin.from("ai_models").select("model_id, enabled, ai_providers!inner(owner_id, name)").eq("ai_providers.owner_id", ownerId);
  const rows = ((data ?? []) as unknown as { model_id: string; enabled: boolean; ai_providers: { name: string } }[]).filter((m) => isVisionModel(m.model_id));
  const label = (m: { model_id: string; ai_providers: { name: string } }) => `${m.ai_providers.name}: ${m.model_id}`;
  return { on: rows.filter((m) => m.enabled).map(label).sort(), off: rows.filter((m) => !m.enabled).map(label).sort() };
}
