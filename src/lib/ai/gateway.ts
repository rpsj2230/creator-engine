import { anthropicChat, anthropicListModels } from "./anthropic";
import { claudeCacheReadFactor, claudeStoredPrice, claudeTier, isAnthropic } from "./anthropic-core";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { ContextIncompleteError, loadBrandContext } from "./context";
import { compactContext, compactInput, needsCompact } from "./compact";
import { activeRests, classifyFailure, restFromSuccess, restKey, restNote, untilText, type ActiveRests, type RestCall } from "./limits";

// Marks a fresh start for a provider (a new key saved, switched on again):
// its rests from before are forgotten.
export const PROVIDER_FRESH_START = "ai.provider_fresh_start";
import { chat, listModels, ProviderError } from "./openai-compatible";
import { deferProvider, estimateCostUsd, extendRoute, freeFirst, guessFamily, guessTier, healthKey, healthRank, isFreeChatModel, isPaid, isStrongFreeModel, modelHealth, paidTurnNow, planAgentRoute, planRoute, rankByHealth, withSameFamily, type RecentCall, type Skipped } from "./router";
import type { Agent, ChatMessage, Model, Provider, ProviderUsage } from "./types";

export type GatewayResult =
  | {
      ok: true;
      text: string;
      provider: string;
      model: string;
      family: string;
      degraded: boolean;
      // False when a different model family was asked for and only the same
      // family could answer.
      independent?: boolean;
      attempts: number;
      constitutionVersion: number;
    }
  | {
      ok: false;
      reason: "paused" | "agent_unavailable" | "context_incomplete" | "no_model_available" | "all_attempts_failed";
      detail: string;
      skipped: Skipped[];
    };

export type AgentRequest = {
  brandId: string;
  ownerId: string;
  agentKey: string;
  task: string;
  input: string;
  excludeFamilies?: string[];
  allowDegraded?: boolean;
  maxTokens?: number;
  // The whole task's time. Work that runs in the background (suggestions,
  // ideas, profile texts) may take longer than work the owner waits on.
  budgetMs?: number;
  // How hard a Claude model thinks (default "medium"); other providers ignore it.
  effort?: "low" | "medium" | "high";
  // The opening part of `input` that repeats across calls, kept in Claude's
  // prompt cache (the system prompt is always cached).
  cachePrefix?: string;
  // What the work is about (a post's title, angle, campaign), so that with
  // many Personal knowledge facts only the relevant ones are sent.
  knowledgeFocus?: string;
};

type ProviderRow = Omit<Provider, "has_key"> & { secret_id: string | null };

const compactMessages = (messages: ChatMessage[]): ChatMessage[] =>
  messages.map((m) => (typeof m.content !== "string" ? m : m.role === "system" ? { ...m, content: compactContext(m.content) } : m.role === "user" ? { ...m, content: compactInput(m.content) } : m));

// A model's recent failures count against it for this long, then it is given
// a fresh start.
const HEALTH_WINDOW_MS = 3 * 3_600_000;
// One task may try this many models, for this long in total, and wait this
// long for any one of them. Free models can be slow, but a task that waits a
// minute each on ten of them outlives the job that asked for it.
const MAX_ATTEMPTS = 10;
// The critic and the fact checker judge whether a post's personal details are
// real, so they see the owner's verified Personal knowledge too. Without it,
// facts the owner gave ("I moved from New Delhi") were marked unsupported or
// invented and good posts were rejected. As for any agent, the facts go only
// to providers the owner allows to receive them.
const REVIEWS_PERSONAL_FACTS = new Set(["critic", "fact_checker"]);
const TASK_BUDGET_MS = 150_000;
// A model that answered last time is given longer than one that has not
// proved itself lately, so an unresponsive model costs little.
const PROVEN_ATTEMPT_MS = 80_000;
const UNPROVEN_ATTEMPT_MS = 45_000;

async function loadRouting(admin: SupabaseClient, ownerId: string) {
  const [providers, models, calls, recent] = await Promise.all([
    admin
      .from("ai_providers")
      .select("id, name, base_url, enabled, priority, requests_per_minute, requests_per_day, allow_personal_data, secret_id")
      .eq("owner_id", ownerId),
    admin.from("ai_models").select("*, ai_providers!inner(owner_id)").eq("ai_providers.owner_id", ownerId),
    admin
      .from("ai_calls")
      .select("provider_id, created_at")
      .eq("owner_id", ownerId)
      .in("status", ["ok", "error", "rate_limited"])
      .gte("created_at", new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString()),
    // What happened lately, newest first, to try working models before ones
    // that have just failed several times running.
    admin
      .from("ai_calls")
      .select("provider_id, model_id, status, latency_ms, error, created_at")
      .eq("owner_id", ownerId)
      .in("status", ["ok", "error", "rate_limited"])
      .gte("created_at", new Date(Date.now() - HEALTH_WINDOW_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(400),
  ]);
  const rests = await readRests(admin, ownerId, (recent.data ?? []) as RestCall[]);
  const failed = providers.error ?? models.error ?? calls.error;
  if (failed) throw new Error(`Could not load AI routing data: ${failed.message}`);

  const minuteAgo = Date.now() - 60_000;
  const usage: Record<string, ProviderUsage> = {};
  for (const call of calls.data ?? []) {
    if (!call.provider_id) continue;
    const entry = (usage[call.provider_id] ??= { lastMinute: 0, today: 0 });
    entry.today += 1;
    if (new Date(call.created_at).getTime() >= minuteAgo) entry.lastMinute += 1;
  }
  return {
    providers: ((providers.data ?? []) as ProviderRow[]).map((p) => ({ ...p, has_key: p.secret_id !== null })),
    models: (models.data ?? []) as Model[],
    usage,
    health: modelHealth((recent.data ?? []) as RecentCall[]),
    rests,
  };
}

// The providers and models resting now (limits.ts): the rest notes of the
// last day, ended early by a newer successful answer or a new key.
export async function readRests(admin: SupabaseClient, ownerId: string, recentCalls?: RestCall[]): Promise<ActiveRests> {
  const since = new Date(Date.now() - 26 * 3_600_000).toISOString();
  const [{ data: noted }, { data: okRows }, { data: fresh }] = await Promise.all([
    admin.from("ai_calls").select("provider_id, model_id, status, error, created_at").eq("owner_id", ownerId).like("error", "[rest %").gte("created_at", since).order("created_at", { ascending: false }).limit(300),
    recentCalls ? Promise.resolve({ data: [] as RestCall[] }) : admin.from("ai_calls").select("provider_id, model_id, status, error, created_at").eq("owner_id", ownerId).eq("status", "ok").gte("created_at", since).order("created_at", { ascending: false }).limit(300),
    admin.from("audit_logs").select("entity_id, created_at").eq("action", PROVIDER_FRESH_START).gte("created_at", since).order("created_at", { ascending: false }).limit(100),
  ]);
  const seen = new Set<string>();
  const calls = [...((noted ?? []) as RestCall[]), ...(recentCalls ?? []), ...((okRows ?? []) as RestCall[])]
    .filter((c) => {
      const key = `${c.provider_id}|${c.model_id}|${c.created_at}|${c.status}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const freshStart = new Map<string, string>();
  for (const f of (fresh ?? []) as { entity_id: string; created_at: string }[]) if (!freshStart.has(f.entity_id)) freshStart.set(f.entity_id, f.created_at);
  return activeRests(calls, new Date(), freshStart);
}

async function monthSpend(admin: SupabaseClient, brandId: string) {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const { data } = await admin.from("ai_calls").select("cost_usd").eq("brand_id", brandId).gte("created_at", start.toISOString());
  return (data ?? []).reduce((sum, row) => sum + Number(row.cost_usd), 0);
}

async function notify(admin: SupabaseClient, brandId: string, title: string, body: string, severity: "warning" | "critical") {
  // Never the same alert again while one is unread, nor more than once a day.
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data } = await admin.from("notifications").select("id").eq("brand_id", brandId).eq("title", title).or(`read_at.is.null,created_at.gt.${since}`).limit(1);
  if (data && data.length > 0) return;
  await admin.from("notifications").insert({ brand_id: brandId, type: "ai", severity, title, body, link: "/ai" });
}

// Runs one agent task: loads the agent's instructions and the brand context,
// chooses a model, falls back on failure, and records every attempt.
export async function runAgent(request: AgentRequest): Promise<GatewayResult> {
  const admin = createAdminClient();
  const fail = (reason: Extract<GatewayResult, { ok: false }>["reason"], detail: string, skipped: Skipped[] = []): GatewayResult => ({
    ok: false,
    reason,
    detail,
    skipped,
  });

  const { data: brand } = await admin.from("brands").select("ai_paused, ai_monthly_budget_usd").eq("id", request.brandId).single();
  if (!brand) return fail("agent_unavailable", "Brand not found.");
  if (brand.ai_paused) return fail("paused", "AI work is paused for this brand.");

  const { data: agents } = await admin
    .from("ai_agents")
    .select("*")
    .eq("key", request.agentKey)
    .or(`brand_id.is.null,brand_id.eq.${request.brandId}`);
  // A brand's own version of an agent takes precedence over the default.
  const agent = ((agents ?? []) as (Agent & { brand_id: string | null })[]).sort((a, b) => (a.brand_id ? -1 : 1) - (b.brand_id ? -1 : 1))[0];
  if (!agent || !agent.enabled) return fail("agent_unavailable", `Agent "${request.agentKey}" is missing or disabled.`);

  let context;
  try {
    context = await loadBrandContext(admin, request.brandId, agent.needs_personal_knowledge || REVIEWS_PERSONAL_FACTS.has(agent.key), request.knowledgeFocus);
  } catch (error) {
    if (error instanceof ContextIncompleteError) {
      await notify(admin, request.brandId, "AI work paused: brand context incomplete", error.message, "critical");
      return fail("context_incomplete", error.message);
    }
    throw error;
  }

  const routing = await loadRouting(admin, request.ownerId);
  const { providers, models, usage, health } = routing;
  const remaining = Number(brand.ai_monthly_budget_usd) - (await monthSpend(admin, request.brandId));
  // A brand can pin an explicit, ordered list of models to an agent (a default
  // plus up to nine fallbacks, across any provider). When set, that list wins
  // over tier-based routing. The query is tolerant of the table not yet being
  // migrated: a missing table yields no rows, so routing falls back to tiers.
  const { data: routeRows } = await admin
    .from("agent_routes")
    .select("model_id, position")
    .eq("brand_id", request.brandId)
    .eq("agent_key", agent.key)
    .order("position", { ascending: true });
  const orderedModelIds = (routeRows ?? []).map((row) => row.model_id as string);
  const usingRoute = orderedModelIds.length > 0;
  const plan = usingRoute
    ? planAgentRoute(providers, models, usage, orderedModelIds, {
        excludeFamilies: request.excludeFamilies,
        containsPersonalData: context.containsPersonalData,
        remainingBudgetUsd: remaining,
      })
    : planRoute(providers, models, usage, {
        tier: agent.tier,
        excludeFamilies: request.excludeFamilies,
        containsPersonalData: context.containsPersonalData,
        remainingBudgetUsd: remaining,
        allowDegraded: request.allowDegraded,
      });
  // After a pinned list, the models ordinary routing would use are added, so
  // the work can still reach another provider when every pinned model fails.
  const beyond = usingRoute
    ? planRoute(providers, models, usage, {
        tier: agent.tier,
        excludeFamilies: request.excludeFamilies,
        containsPersonalData: context.containsPersonalData,
        remainingBudgetUsd: remaining,
        allowDegraded: true,
      }).candidates
    : [];
  let queue = freeFirst(rankByHealth(extendRoute(plan.candidates, beyond), health, new Set(orderedModelIds)), new Set(orderedModelIds));
  // When the caller asked for a different model family (a reviewer must not be
  // the writer's own family) and none of those is answering, the same family
  // is used as a last resort rather than leaving the work undone.
  if ((request.excludeFamilies ?? []).length > 0) {
    const anyFamily = planRoute(providers, models, usage, {
      tier: agent.tier,
      containsPersonalData: context.containsPersonalData,
      remainingBudgetUsd: remaining,
      allowDegraded: true,
    }).candidates;
    queue = freeFirst(withSameFamily(queue, anyFamily, health), new Set(orderedModelIds));
  }
  // Providers and models resting after a limit or a failure are left out
  // until their time is up; the next ones are tried instead.
  const { rests } = routing;
  const restOf = (c: (typeof queue)[number]) => rests.providers.get(c.provider.id) ?? rests.models.get(restKey(c.provider.id, c.model.model_id)) ?? null;
  const resting = queue.filter((c) => restOf(c));
  queue = queue.filter((c) => !restOf(c));
  const restingNote = [...new Map(resting.map((c) => {
    const r = restOf(c)!;
    return [r.scope === "provider" ? c.provider.name : `${c.provider.name}/${c.model.model_id}`, `${r.scope === "provider" ? c.provider.name : `${c.provider.name}/${c.model.model_id}`} resting ${untilText(r.until)} (${r.reason})`];
  })).values()];
  if (queue.length === 0 && resting.length > 0) {
    const detail = `Every model that could do this is resting: ${restingNote.slice(0, 5).join("; ")}.`;
    await notify(admin, request.brandId, "AI work waiting: providers resting", detail, "warning");
    return fail("no_model_available", detail, plan.skipped);
  }
  if (queue.length === 0) {
    const detail = usingRoute
      ? `None of the models pinned to ${agent.name} are available right now.`
      : `No ${agent.tier} model is available right now for ${agent.name}.`;
    await notify(admin, request.brandId, "AI work waiting: no model available", detail, "warning");
    return fail("no_model_available", detail, plan.skipped);
  }

  const messages: ChatMessage[] = [
    { role: "system", content: `${agent.system_prompt}\n\n${context.text}` },
    { role: "user", content: request.input },
  ];
  const errors: string[] = [];
  const deadline = Date.now() + Math.min(Math.max(request.budgetMs ?? TASK_BUDGET_MS, 30_000), 270_000);
  const failedHere: Record<string, number> = {};
  // Each model is tried in turn. What fails is recorded and the next is tried;
  // a provider that keeps failing is put behind the others.
  for (let attempt = 0; attempt < MAX_ATTEMPTS && queue.length > 0; attempt++) {
    const left = deadline - Date.now();
    if (attempt > 0 && left < 10_000) {
      errors.push("stopped: the time allowed for one task ran out");
      break;
    }
    // When another free attempt would leave too little time for a paid
    // model (the owner has a budget), the paid model goes now.
    const nextProven = healthRank(health[healthKey(queue[0].provider.id, queue[0].model.model_id)]) === 0;
    const paidNow = paidTurnNow(queue, left, nextProven ? PROVEN_ATTEMPT_MS : UNPROVEN_ATTEMPT_MS);
    if (paidNow > 0) queue = [queue[paidNow], ...queue.slice(0, paidNow), ...queue.slice(paidNow + 1)];
    const candidate = queue[0];
    queue = queue.slice(1);
    const proven = healthRank(health[healthKey(candidate.provider.id, candidate.model.model_id)]) === 0;
    const timeoutMs = Math.max(10_000, Math.min(proven || isPaid(candidate) ? PROVEN_ATTEMPT_MS : UNPROVEN_ATTEMPT_MS, left));
    const started = Date.now();
    const base = {
      owner_id: request.ownerId,
      brand_id: request.brandId,
      agent_key: agent.key,
      task: request.task,
      provider_id: candidate.provider.id,
      provider_name: candidate.provider.name,
      model_id: candidate.model.model_id,
      tier: candidate.model.tier,
      attempt,
      degraded: candidate.degraded,
    };
    try {
      const { data: secret, error: secretError } = await admin.rpc("get_ai_provider_secret", { p_provider: candidate.provider.id });
      if (secretError || !secret) throw new ProviderError("API key could not be read", null, false);
      // Free plans with small per-minute limits, and local models, get the
      // same request in short form (compact.ts).
      const sent = needsCompact(candidate.provider) ? compactMessages(messages) : messages;
      const result = isAnthropic(candidate.provider.base_url)
        ? await anthropicChat(secret as string, candidate.model.model_id, messages, { timeoutMs, effort: request.effort, cachePrefix: request.cachePrefix })
        : await chat(candidate.provider.base_url, secret as string, candidate.model.model_id, sent, {
            temperature: Number(agent.temperature),
            maxTokens: request.maxTokens,
            timeoutMs,
          });
      // An answer that says no requests are left starts a rest now.
      const restAfter = restFromSuccess({ provider: candidate.provider, headers: result.limits });
      await admin.from("ai_calls").insert({
        ...base,
        status: "ok",
        ...(restAfter ? { error: restNote(restAfter) } : {}),
        latency_ms: Date.now() - started,
        // The whole prompt's size, cached parts included; the cost counts
        // cached parts at their own (lower, or for a first write higher) price.
        input_tokens: result.inputTokens === null ? null : result.inputTokens + (result.cacheWriteTokens ?? 0) + (result.cacheReadTokens ?? 0),
        output_tokens: result.outputTokens,
        cost_usd: estimateCostUsd(candidate.model, result.inputTokens ?? 0, result.outputTokens ?? 0, {
          write: result.cacheWriteTokens ?? 0,
          read: result.cacheReadTokens ?? 0,
          readFactor: claudeCacheReadFactor(candidate.model.model_id),
        }),
      });
      return {
        ok: true,
        text: result.text,
        provider: candidate.provider.name,
        model: candidate.model.model_id,
        family: candidate.model.family,
        degraded: candidate.degraded,
        independent: !candidate.sameFamily,
        attempts: attempt + 1,
        constitutionVersion: context.constitutionVersion,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      const rateLimited = error instanceof ProviderError && error.rateLimited;
      errors.push(`${candidate.provider.name}/${candidate.model.model_id}: ${message}`);
      // What the failure means: a rest for the whole provider or this model.
      const rest = classifyFailure({
        provider: candidate.provider,
        status: error instanceof ProviderError ? error.status : null,
        message,
        headers: error instanceof ProviderError ? error.headers : undefined,
        streak: (health[healthKey(candidate.provider.id, candidate.model.model_id)]?.streak ?? 0) + 1,
      });
      await admin.from("ai_calls").insert({
        ...base,
        status: rateLimited ? "rate_limited" : "error",
        latency_ms: Date.now() - started,
        error: `${rest ? `${restNote(rest)} ` : ""}${message}`.slice(0, 500),
      });
      // A model the provider has retired will never answer again: the owner is
      // asked (once, as an alert) to switch it off.
      if (rest && /retired/.test(rest.reason)) {
        const title = `Model retired: ${candidate.provider.name} / ${candidate.model.model_id}`;
        const { raiseAlert } = await import("@/lib/alerts-server");
        await raiseAlert(admin, request.brandId, { key: title, title, body: "The provider no longer serves this model. Switch it off in AI Gateway → the provider's models (it rests meanwhile, so nothing waits for it).", link: "/ai", everyHours: 24 * 30 }).catch(() => false);
      }
      // A provider-wide rest: none of its other models is tried in this task.
      if (rest?.scope === "provider") queue = queue.filter((c) => c.provider.id !== candidate.provider.id);
      await admin
        .from("ai_providers")
        .update({ last_status: rateLimited ? "rate_limited" : "error", last_error: message.slice(0, 500), last_checked_at: new Date().toISOString() })
        .eq("id", candidate.provider.id);
      failedHere[candidate.provider.id] = (failedHere[candidate.provider.id] ?? 0) + 1;
      // A wait that ran out, or a provider saying it is over its limit, is
      // reason enough to try another provider next; other failures need two.
      if (rateLimited || /timed out/i.test(message) || failedHere[candidate.provider.id] >= 2) queue = deferProvider(queue, candidate.provider.id);
    }
  }
  // Models in the owner's own order that were left out, and why, come first,
  // so a failure of the others is not read as the fallback skipping them.
  const budget = Number(brand.ai_monthly_budget_usd) || 0;
  const why = (reason: string): string =>
    /no budget remaining/.test(reason)
      ? `paid, and ${budget > 0 ? `this month's AI budget of $${budget} is used up` : "the monthly AI budget is $0"}`
      : /personal knowledge/.test(reason)
        ? "this agent uses your personal knowledge and the provider is not allowed to receive it (AI Gateway → the provider → tick “May receive my personal knowledge”)"
        : reason;
  const notTried = usingRoute ? plan.skipped.filter((s) => s.model) : plan.skipped.filter((s) => s.model && /no budget remaining|personal knowledge/.test(s.reason));
  const byReason = new Map<string, string[]>();
  for (const s of notTried) byReason.set(why(s.reason), [...new Set([...(byReason.get(why(s.reason)) ?? []), s.model as string])]);
  for (const [reason, names] of [...byReason.entries()].reverse()) {
    errors.unshift(`Not tried: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""} (${reason})`);
  }
  await notify(admin, request.brandId, "AI provider failures", errors.join(" | ").slice(0, 900), "warning");
  return fail("all_attempts_failed", errors.join(" | "), plan.skipped);
}

async function ownedProvider(admin: SupabaseClient, providerId: string, ownerId: string) {
  const { data } = await admin.from("ai_providers").select("id, name, base_url, secret_id").eq("id", providerId).eq("owner_id", ownerId).single();
  if (!data) throw new Error("Provider not found.");
  if (!data.secret_id) throw new Error("Save an API key for this provider first.");
  const { data: secret } = await admin.rpc("get_ai_provider_secret", { p_provider: providerId });
  if (!secret) throw new Error("The API key could not be read.");
  return { ...data, secret: secret as string };
}

// Imports the provider's model list. New models arrive disabled so nothing
// is used until the owner has chosen it and set its tier.
export async function syncProviderModels(providerId: string, ownerId: string) {
  const admin = createAdminClient();
  const provider = await ownedProvider(admin, providerId, ownerId);
  try {
    const claude = isAnthropic(provider.base_url);
    const ids = claude ? await anthropicListModels(provider.secret) : await listModels(provider.base_url, provider.secret);
    const isOpenRouter = /openrouter/i.test(provider.base_url);
    // Claude models are paid, not free; all of them are listed (switched off)
    // so the owner chooses which, if any, to pay for.
    const usable = claude ? ids : ids.filter((id) => isFreeChatModel(id, isOpenRouter));
    const { data: existing } = await admin.from("ai_models").select("model_id").eq("provider_id", providerId);
    const known = new Set((existing ?? []).map((m) => m.model_id));
    const fresh = usable.filter((id) => !known.has(id));
    // Claude models whose list price is not known here.
    const unpriced = claude ? fresh.filter((id) => !claudeStoredPrice(id).known) : [];
    if (fresh.length > 0) {
      const { error } = await admin
        .from("ai_models")
        .insert(
          fresh.map((id) => {
            // Every row carries both prices. Rows inserted together must have
            // the same fields: one left out is stored as empty, which the
            // database refuses. Free models cost nothing; a Claude model gets
            // its list price, or the dearest known one when it is not known,
            // so a paid model is never recorded as free.
            const price = claude ? claudeStoredPrice(id) : { input: 0, output: 0 };
            return {
              provider_id: providerId,
              model_id: id,
              family: claude ? "anthropic" : guessFamily(id),
              tier: claude ? claudeTier(id) : guessTier(id),
              enabled: false,
              input_cost_per_mtok: price.input,
              output_cost_per_mtok: price.output,
            };
          }),
        );
      if (error) throw new Error(error.message);
    }
    await admin.from("ai_providers").update({ last_status: "ok", last_error: null, last_checked_at: new Date().toISOString() }).eq("id", providerId);
    return { total: usable.length, added: fresh.length, hidden: ids.length - usable.length, paid: claude, unpriced: unpriced.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    await admin.from("ai_providers").update({ last_status: "error", last_error: message.slice(0, 500), last_checked_at: new Date().toISOString() }).eq("id", providerId);
    throw new Error(message);
  }
}

// Sends one tiny request to prove the key and model work, and records it.
export async function testModel(modelRowId: string, ownerId: string) {
  const admin = createAdminClient();
  const { data: model } = await admin.from("ai_models").select("*").eq("id", modelRowId).single();
  if (!model) throw new Error("Model not found.");
  const provider = await ownedProvider(admin, model.provider_id, ownerId);
  const started = Date.now();
  const base = { owner_id: ownerId, task: "connection_test", provider_id: provider.id, provider_name: provider.name, model_id: model.model_id, tier: model.tier };
  try {
    const probe: ChatMessage[] = [{ role: "user", content: "Reply with the single word: ready" }];
    const result = isAnthropic(provider.base_url)
      ? await anthropicChat(provider.secret, model.model_id, probe)
      : await chat(provider.base_url, provider.secret, model.model_id, probe, {
      temperature: 0,
      timeoutMs: 30_000,
    });
    await admin.from("ai_calls").insert({ ...base, status: "ok", latency_ms: Date.now() - started, input_tokens: result.inputTokens, output_tokens: result.outputTokens });
    await admin.from("ai_providers").update({ last_status: "ok", last_error: null, last_checked_at: new Date().toISOString() }).eq("id", provider.id);
    return { latencyMs: Date.now() - started, reply: result.text.trim().slice(0, 80) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const rateLimited = error instanceof ProviderError && error.rateLimited;
    await admin.from("ai_calls").insert({ ...base, status: rateLimited ? "rate_limited" : "error", latency_ms: Date.now() - started, error: message.slice(0, 500) });
    await admin.from("ai_providers").update({ last_status: "error", last_error: message.slice(0, 500), last_checked_at: new Date().toISOString() }).eq("id", provider.id);
    throw new Error(message);
  }
}


// Cleans up a provider's models: removes utility and non-free models, and
// re-detects tier and family on the chat models that remain.
export async function tidyModels(providerId: string, ownerId: string): Promise<{ removed: number; classified: number }> {
  const admin = createAdminClient();
  const { data: provider } = await admin.from("ai_providers").select("id, base_url").eq("id", providerId).eq("owner_id", ownerId).maybeSingle();
  if (!provider) throw new Error("Provider not found.");
  const isOpenRouter = /openrouter/i.test(provider.base_url);
  const { data: models } = await admin.from("ai_models").select("id, model_id").eq("provider_id", providerId);
  let removed = 0;
  let classified = 0;
  for (const m of models ?? []) {
    if (!isStrongFreeModel(m.model_id, isOpenRouter)) {
      const { error } = await admin.from("ai_models").delete().eq("id", m.id);
      if (!error) removed += 1;
      continue;
    }
    const { error } = await admin.from("ai_models").update({ tier: "strong", family: guessFamily(m.model_id) }).eq("id", m.id);
    if (!error) classified += 1;
  }
  return { removed, classified };
}