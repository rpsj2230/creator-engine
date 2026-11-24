import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { chat } from "./openai-compatible";
import { isVisionModel, parseVisionReply, visionPrompt, type MediaDescription } from "./vision-core";

type ModelRow = { model_id: string; tier: string; enabled: boolean; priority?: number | null; ai_providers: { id: string; name: string; base_url: string; enabled?: boolean | null } };

export type VisionOutcome = ({ ok: true; model: string } & MediaDescription) | { ok: false; reason: string };

// Asks the owner's enabled models that can see, strongest first, to describe an
// image. Each is tried in turn, so one that is busy, out of free quota, or
// turns out not to accept images does not stop the next.
export async function describeImage(opts: { ownerId: string; brandId: string; dataUrl: string; kind: "image" | "video"; filename: string }): Promise<VisionOutcome> {
  const admin = createAdminClient();
  const [{ data: brand }, { data: pillars }, { data: models }] = await Promise.all([
    admin.from("brands").select("name, ai_paused").eq("id", opts.brandId).maybeSingle(),
    admin.from("content_pillars").select("name").eq("brand_id", opts.brandId).limit(12),
    admin.from("ai_models").select("*, ai_providers!inner(id, name, base_url, enabled, owner_id)").eq("ai_providers.owner_id", opts.ownerId).eq("enabled", true),
  ]);
  if (brand?.ai_paused) return { ok: false, reason: "AI work is paused for this brand." };
  const candidates = ((models ?? []) as unknown as ModelRow[])
    .filter((m) => m.ai_providers?.enabled !== false && isVisionModel(m.model_id))
    .sort((a, b) => Number(b.tier === "strong") - Number(a.tier === "strong") || (a.priority ?? 100) - (b.priority ?? 100))
    .slice(0, 5);
  if (candidates.length === 0) {
    return { ok: false, reason: "None of your enabled AI models can look at images. In AI Gateway, enable one whose name includes “vision” (or a Gemini, Llama 3.2 Vision, Llama 4, Qwen-VL or Pixtral model)." };
  }

  const prompt = visionPrompt({ kind: opts.kind, filename: opts.filename, brandName: brand?.name ?? "the brand", pillars: (pillars ?? []).map((p) => String(p.name)) });
  let last = "No model answered.";
  for (const model of candidates) {
    try {
      const { data: secret } = await admin.rpc("get_ai_provider_secret", { p_provider: model.ai_providers.id });
      if (!secret) {
        last = `${model.ai_providers.name} has no API key saved.`;
        continue;
      }
      const result = await chat(
        model.ai_providers.base_url,
        secret as string,
        model.model_id,
        [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: opts.dataUrl } }] }],
        { temperature: 0.2, maxTokens: 400, timeoutMs: 40_000 },
      );
      const parsed = parseVisionReply(result.text);
      if (parsed) return { ok: true, model: model.model_id, ...parsed };
      last = `${model.model_id} did not return a usable description.`;
    } catch (error) {
      last = `${model.model_id}: ${error instanceof Error ? error.message.slice(0, 160) : "failed"}`;
    }
  }
  return { ok: false, reason: last };
}
