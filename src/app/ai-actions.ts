"use server";

import { MAX_PINNED } from "@/lib/ai/route-view";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { getActiveBrand, getUser } from "@/lib/brand";
import { PROVIDER_PRESETS } from "@/lib/ai/presets";
import { runAgent, syncProviderModels, testModel, tidyModels } from "@/lib/ai/gateway";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}
function done(path: string, message: string): never {
  redirect(`${path}?notice=${encodeURIComponent(message)}`);
}
const NEEDS_SECRET =
  "The server is missing SUPABASE_SECRET_KEY. Add the Supabase secret key to the deployment's environment variables, then redeploy.";

const optionalInt = z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().positive().nullable());

// ------------------------------------------------------------------ providers
export async function addProvider(formData: FormData) {
  const preset = PROVIDER_PRESETS.find((p) => p.id === formData.get("preset"));
  if (!preset) fail("/ai", "Choose a provider.");
  await getUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_providers")
    .insert({
      name: preset.id === "custom" ? `Custom provider ${Date.now().toString().slice(-4)}` : preset.name,
      base_url: preset.id === "custom" ? "https://example.com/v1" : preset.base_url,
      requests_per_minute: preset.requests_per_minute,
      requests_per_day: preset.requests_per_day,
      notes: preset.note,
      enabled: false,
    })
    .select("id")
    .single();
  if (error || !data) fail("/ai", error?.code === "23505" ? `${preset.name} is already added.` : (error?.message ?? "Could not add provider."));
  redirect(`/ai/providers/${data.id}`);
}

const providerInput = z.object({
  name: z.string().trim().min(2).max(60),
  base_url: z.string().trim().url().startsWith("https://", "The address must start with https://"),
  priority: z.coerce.number().int().min(0).max(1000),
  requests_per_minute: optionalInt,
  requests_per_day: optionalInt,
});

export async function updateProvider(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/ai/providers/${id}`;
  const parsed = providerInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail(path, parsed.error.issues[0].message);
  const supabase = await createClient();
  const { error } = await supabase
    .from("ai_providers")
    .update({
      ...parsed.data,
      allow_personal_data: formData.get("allow_personal_data") === "on",
    })
    .eq("id", id);
  if (error) fail(path, error.message);
  revalidatePath("/ai", "layout");
  done(path, "Provider saved.");
}

// Activates or deactivates a provider as a whole, in place (no reload).
// Deactivating switches all its models off and remembers which were on;
// activating switches the same ones back on.
export async function setProviderActive(id: string, active: boolean): Promise<{ ok: boolean; message: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "That provider was not found." };
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, message: "Only the brand owner can change providers." };
  const user = await getUser();
  const supabase = await createClient();
  const { data: provider } = await supabase.from("ai_providers").select("id, name, secret_id").eq("id", id).maybeSingle();
  if (!provider) return { ok: false, message: "That provider was not found." };
  const { PROVIDER_OFF_ACTION, modelsToRestore, switchMessage } = await import("@/lib/ai/provider-switch");
  const { data: models, error: modelsError } = await supabase.from("ai_models").select("id, enabled").eq("provider_id", id);
  if (modelsError) return { ok: false, message: modelsError.message };
  const rows = (models ?? []) as { id: string; enabled: boolean }[];

  if (!active) {
    const on = rows.filter((m) => m.enabled).map((m) => m.id);
    // Remembered first, so the same models can come back on.
    if (on.length > 0) {
      await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: PROVIDER_OFF_ACTION, entity_type: "ai_provider", entity_id: id, details: { provider: provider.name, model_ids: on } });
      const { error } = await supabase.from("ai_models").update({ enabled: false }).eq("provider_id", id).eq("enabled", true);
      if (error) return { ok: false, message: error.message };
    }
    const { error } = await supabase.from("ai_providers").update({ enabled: false }).eq("id", id);
    if (error) return { ok: false, message: error.message };
    revalidatePath("/ai", "layout");
    return { ok: true, message: switchMessage(provider.name, false, on.length, Boolean(provider.secret_id)) };
  }

  const { error } = await supabase.from("ai_providers").update({ enabled: true }).eq("id", id);
  if (error) return { ok: false, message: error.message };
  // Switched on again: its rests from before are forgotten.
  const { PROVIDER_FRESH_START } = await import("@/lib/ai/gateway");
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, action: PROVIDER_FRESH_START, entity_type: "ai_provider", entity_id: id, details: { why: "activated" } });
  const { data: record } = await supabase.from("audit_logs").select("details").eq("action", PROVIDER_OFF_ACTION).eq("entity_id", id).order("id", { ascending: false }).limit(1);
  const restore = modelsToRestore(record?.[0]?.details, rows.filter((m) => !m.enabled).map((m) => m.id));
  if (restore.length > 0) {
    const { error: restoreError } = await supabase.from("ai_models").update({ enabled: true }).in("id", restore);
    if (restoreError) return { ok: false, message: restoreError.message };
  }
  revalidatePath("/ai", "layout");
  const on = restore.length + rows.filter((m) => m.enabled).length;
  return { ok: true, message: switchMessage(provider.name, true, on, Boolean(provider.secret_id)) };
}

export async function deleteProvider(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("ai_providers").delete().eq("id", String(formData.get("id")));
  if (error) fail("/ai", error.message);
  revalidatePath("/ai", "layout");
  done("/ai", "Provider removed and its key deleted.");
}

export async function saveProviderKey(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/ai/providers/${id}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_ai_provider_secret", {
    p_provider: id,
    p_secret: String(formData.get("api_key") ?? ""),
  });
  if (error) fail(path, error.message);
  // A new key: the provider's rests from before (a refused key, limits) are forgotten.
  const { PROVIDER_FRESH_START } = await import("@/lib/ai/gateway");
  const brand = await getActiveBrand();
  await supabase.from("audit_logs").insert({ brand_id: brand.id, action: PROVIDER_FRESH_START, entity_type: "ai_provider", entity_id: id, details: { why: "new key" } });
  revalidatePath(path);
  done(path, "API key saved. It is stored encrypted and cannot be viewed again.");
}

export async function tidyModelsAction(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/ai/providers/${id}`;
  if (!adminConfigured()) fail(path, NEEDS_SECRET);
  const user = await getUser();
  let result;
  try {
    result = await tidyModels(id, user.id);
  } catch (error) {
    fail(path, error instanceof Error ? error.message : "Could not tidy the model list.");
  }
  revalidatePath(path);
  done(path, `Kept ${result.classified} strong free model${result.classified === 1 ? "" : "s"} and removed ${result.removed} other${result.removed === 1 ? "" : "s"} (fast, paid, or utility).`);
}

export async function syncModels(formData: FormData) {
  const id = String(formData.get("id"));
  const path = `/ai/providers/${id}`;
  if (!adminConfigured()) fail(path, NEEDS_SECRET);
  const user = await getUser();
  let result;
  try {
    result = await syncProviderModels(id, user.id);
  } catch (error) {
    fail(path, error instanceof Error ? error.message : "Could not load models.");
  }
  revalidatePath(path);
  if (result.paid) {
    done(
      path,
      `Found ${result.total} Claude models, ${result.added} new. They start switched off. Claude models are paid for by use on your Anthropic account (there is no free allowance), so switch one on only if you mean to pay for it; the list price of each is filled in for the spend estimate.${
        result.unpriced > 0 ? ` ${result.unpriced} older model${result.unpriced === 1 ? " has" : "s have"} no price known to the app and ${result.unpriced === 1 ? "is" : "are"} marked with the highest Claude price, so the estimate errs high: correct it below if you use ${result.unpriced === 1 ? "it" : "one"}.` : ""
      }`,
    );
  }
  done(path, `Found ${result.total} free chat models, ${result.added} new${result.hidden ? ` (${result.hidden} embedding/utility models hidden)` : ""}. New models start disabled; strong ones are marked automatically.`);
}

// ------------------------------------------------------------------ models
export async function updateModels(formData: FormData) {
  const providerId = String(formData.get("provider_id"));
  const path = `/ai/providers/${providerId}`;
  const supabase = await createClient();
  const { data: models, error } = await supabase.from("ai_models").select("id").eq("provider_id", providerId);
  if (error) fail(path, error.message);
  for (const model of models ?? []) {
    if (!formData.has(`tier_${model.id}`)) continue;
    const tier = formData.get(`tier_${model.id}`) === "strong" ? "strong" : "fast";
    const input = Number(formData.get(`in_${model.id}`) ?? 0);
    const output = Number(formData.get(`out_${model.id}`) ?? 0);
    const priorityRaw = Number(formData.get(`priority_${model.id}`));
    const { error: updateError } = await supabase
      .from("ai_models")
      .update({
        enabled: formData.get(`enabled_${model.id}`) === "on",
        tier,
        priority: Number.isInteger(priorityRaw) && priorityRaw >= 0 && priorityRaw <= 1000 ? priorityRaw : 100,
        family: String(formData.get(`family_${model.id}`) ?? "unknown").trim().toLowerCase() || "unknown",
        input_cost_per_mtok: Number.isFinite(input) && input >= 0 ? input : 0,
        output_cost_per_mtok: Number.isFinite(output) && output >= 0 ? output : 0,
      })
      .eq("id", model.id);
    if (updateError) fail(path, updateError.message);
  }
  revalidatePath(path);
  done(path, "Models saved.");
}

export async function testModelAction(formData: FormData) {
  const providerId = String(formData.get("provider_id"));
  const path = `/ai/providers/${providerId}`;
  if (!adminConfigured()) fail(path, NEEDS_SECRET);
  const user = await getUser();
  let result;
  try {
    result = await testModel(String(formData.get("model_id")), user.id);
  } catch (error) {
    fail(path, `Test failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  revalidatePath(path);
  done(path, `Test passed in ${result.latencyMs} ms. Reply: "${result.reply}"`);
}

// Asks every switched-on model a one-word question and reports which
// answered. It proves the fall-over has somewhere to go, and it teaches the
// router: models that just answered are tried first from now on.
export async function testAllModels() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("/ai", "Only the brand owner can test the models.");
  if (!adminConfigured()) fail("/ai", NEEDS_SECRET);
  const user = await getUser();
  const supabase = await createClient();
  const { data: settings } = await supabase.from("brands").select("ai_monthly_budget_usd").eq("id", brand.id).maybeSingle();
  const hasBudget = Number((settings as { ai_monthly_budget_usd?: number | null } | null)?.ai_monthly_budget_usd ?? 0) > 0;
  const { probeModels } = await import("@/lib/ai/probe");
  const { probeSummary } = await import("@/lib/ai/probe-core");
  // Asking every model takes a while: it runs in the background, and the page
  // shows its progress and updates itself.
  const { startAiTask } = await import("@/lib/ai-task");
  const { started } = await startAiTask(createAdminClient(), {
    brandId: brand.id,
    userId: user.id,
    kind: "model_test",
    link: "/ai",
    work: async () => {
      const outcome = await probeModels(user.id, { includePaid: hasBudget });
      return { ok: true, message: probeSummary(outcome.results, outcome.skippedPaid) };
    },
  });
  done("/ai", started ? "Testing every model now; this page updates by itself when the answers are in." : "The models are already being tested; this page updates by itself.");
}

// ------------------------------------------------------------------ brand AI settings
export async function saveAiSettings(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("/ai", "Only the brand owner can change AI settings.");
  const budget = Number(formData.get("budget"));
  if (!Number.isFinite(budget) || budget < 0) fail("/ai", "Enter a budget of zero or more.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("brands")
    .update({ ai_monthly_budget_usd: budget, ai_paused: formData.get("paused") === "on" })
    .eq("id", brand.id);
  if (error) fail("/ai", error.message);
  revalidatePath("/ai", "layout");
  done("/ai", "AI settings saved.");
}

// ------------------------------------------------------------------ agents
const agentInput = z.object({
  key: z.string().min(1),
  system_prompt: z.string().trim().min(40, "Instructions are too short to be useful.").max(8000),
  tier: z.enum(["fast", "strong"]),
  temperature: z.coerce.number().min(0).max(2),
});

export async function saveAgentOverride(formData: FormData) {
  const path = "/ai/agents";
  const parsed = agentInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail(path, parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can change agent instructions.");
  const supabase = await createClient();

  const { data: rows, error } = await supabase
    .from("ai_agents")
    .select("*")
    .eq("key", parsed.data.key)
    .or(`brand_id.is.null,brand_id.eq.${brand.id}`);
  if (error) fail(path, error.message);
  const own = rows?.find((r) => r.brand_id === brand.id);
  const base = rows?.find((r) => r.brand_id === null) ?? own;
  if (!base) fail(path, "Agent not found.");

  const values = {
    system_prompt: parsed.data.system_prompt,
    tier: parsed.data.tier,
    temperature: parsed.data.temperature,
    enabled: formData.get("enabled") === "on",
  };
  const result = own
    ? await supabase.from("ai_agents").update(values).eq("id", own.id)
    : await supabase.from("ai_agents").insert({
        brand_id: brand.id,
        key: base.key,
        name: base.name,
        responsibility: base.responsibility,
        independent_of: base.independent_of,
        needs_personal_knowledge: base.needs_personal_knowledge,
        sort_order: base.sort_order,
        ...values,
      });
  if (result.error) fail(path, result.error.message);
  revalidatePath(path);
  done(path, `${base.name} updated for ${brand.name}.`);
}

// Saves the owner's own order of models for one agent: the default first, then
// fallbacks, drawn from any provider. It replaces the agent's whole order.
// Every other switched-on model is still tried after it, automatically.
export async function saveAgentRoute(formData: FormData) {
  const path = "/ai/agents";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can change agent routing.");
  const agentKey = String(formData.get("key") ?? "").trim();
  if (!agentKey) fail(path, "Missing agent.");
  // getAll preserves the order of the hidden inputs, which is the chosen order.
  const ids = [...new Set(formData.getAll("model_ids").map((v) => String(v)).filter(Boolean))].slice(0, MAX_PINNED);
  const supabase = await createClient();

  // Keep only models the owner actually has (RLS already limits visibility),
  // preserving the chosen order.
  let clean: string[] = [];
  if (ids.length > 0) {
    const { data: owned, error } = await supabase.from("ai_models").select("id").in("id", ids);
    if (error) fail(path, error.message);
    const valid = new Set((owned ?? []).map((m) => m.id as string));
    clean = ids.filter((id) => valid.has(id));
  }

  // Models of deactivated providers are not shown on the page; they keep
  // their place in the saved order, after the shown ones, for when the
  // provider is activated again.
  const { data: savedRows } = await supabase.from("agent_routes").select("model_id, position").eq("brand_id", brand.id).eq("agent_key", agentKey).order("position", { ascending: true });
  const shown = clean.length;
  const saved = (savedRows ?? []).map((r) => r.model_id as string).filter((id) => !clean.includes(id));
  if (saved.length > 0) {
    const { data: hiddenRows } = await supabase.from("ai_models").select("id, ai_providers!inner(enabled)").in("id", saved).eq("ai_providers.enabled", false);
    const { mergeHiddenRoute } = await import("@/lib/ai/provider-switch");
    clean = mergeHiddenRoute(clean, saved, new Set((hiddenRows ?? []).map((r) => r.id as string)), MAX_PINNED);
  }

  // Replace the agent's route atomically: clear, then insert the new order.
  const del = await supabase.from("agent_routes").delete().eq("brand_id", brand.id).eq("agent_key", agentKey);
  if (del.error) fail(path, del.error.message);
  if (clean.length > 0) {
    const rows = clean.map((model_id, position) => ({ brand_id: brand.id, agent_key: agentKey, model_id, position }));
    const ins = await supabase.from("agent_routes").insert(rows);
    if (ins.error) fail(path, ins.error.message);
  }
  revalidatePath(path);
  done(
    path,
    shown > 0
      ? `Routing saved: ${shown} model${shown === 1 ? "" : "s"} in order for this agent.`
      : "Routing cleared. This agent will use automatic tier-based routing.",
  );
}

// Puts one model at the top of every agent's order at once.
export async function putModelFirstEverywhere(formData: FormData) {
  const path = "/ai/agents";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can change agent routing.");
  const modelId = String(formData.get("model_id") ?? "").trim();
  if (!modelId) fail(path, "Choose a model.");
  const supabase = await createClient();
  const { data: model } = await supabase.from("ai_models").select("id, model_id, input_cost_per_mtok, output_cost_per_mtok").eq("id", modelId).maybeSingle();
  if (!model) fail(path, "That model is not one of yours.");
  const { putModelFirstForAll } = await import("@/lib/ai/route-first");
  let result: { agents: string[]; failed: string[] } = { agents: [], failed: [] };
  try {
    result = await putModelFirstForAll(supabase, brand.id, modelId);
  } catch (error) {
    fail(path, error instanceof Error ? error.message : "Could not change the routing.");
  }
  revalidatePath(path);
  const paid = Number(model.input_cost_per_mtok) > 0 || Number(model.output_cost_per_mtok) > 0;
  const { data: budgetRow } = await supabase.from("brands").select("ai_monthly_budget_usd").eq("id", brand.id).maybeSingle();
  const budget = Number((budgetRow as { ai_monthly_budget_usd?: number | null } | null)?.ai_monthly_budget_usd ?? 0) || 0;
  const budgetNote = paid && budget <= 0 ? " It is a paid model and the monthly AI budget is $0, so it is skipped until you set a budget." : "";
  if (result.failed.length > 0) fail(path, `${model.model_id} is first for ${result.agents.length} agents; ${result.failed.length} could not be changed (${result.failed.join(", ")}).`);
  done(path, `${model.model_id} is now first for all ${result.agents.length} agents. Each agent's other models follow it in the same order.${budgetNote}`);
}

export async function resetAgent(formData: FormData) {
  const path = "/ai/agents";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can change agent instructions.");
  const supabase = await createClient();
  const { error } = await supabase.from("ai_agents").delete().eq("brand_id", brand.id).eq("key", String(formData.get("key")));
  if (error) fail(path, error.message);
  revalidatePath(path);
  done(path, "Agent reset to the default instructions.");
}

export type TrialState = { output?: string; meta?: string; error?: string } | null;

// Lets the owner try an agent on a real request and see exactly what the
// gateway did. Uses the same path as automated work.
export async function tryAgent(_previous: TrialState, formData: FormData): Promise<TrialState> {
  if (!adminConfigured()) return { error: NEEDS_SECRET };
  const input = String(formData.get("input") ?? "").trim();
  if (input.length < 5) return { error: "Enter a request for the agent." };
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { error: "Only the brand owner can run agents manually." };
  const user = await getUser();
  const result = await runAgent({
    brandId: brand.id,
    ownerId: user.id,
    agentKey: String(formData.get("key")),
    task: "manual_trial",
    input,
    maxTokens: 1200,
  });
  revalidatePath("/ai", "layout");
  if (!result.ok) {
    const skipped = result.skipped.map((s) => `${s.provider}${s.model ? `/${s.model}` : ""}: ${s.reason}`).join("; ");
    return { error: `${result.detail}${skipped ? ` Skipped: ${skipped}.` : ""}` };
  }
  return {
    output: result.text,
    meta: `${result.provider} / ${result.model} · attempt ${result.attempts} · Brand Constitution version ${result.constitutionVersion}${result.degraded ? " · lower-tier fallback" : ""}`,
  };
}
