import type { Metadata } from "next";
import { putModelFirstEverywhere, resetAgent, saveAgentOverride } from "@/app/ai-actions";
import { AgentTrial } from "@/components/agent-trial";
import { AgentRouteEditor, type RouteModel } from "@/components/agent-route-editor";
import { AiNav } from "@/components/ai-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { tableReady } from "@/lib/guard";

export const metadata: Metadata = { title: "Agent team" };

type AgentRow = {
  id: string;
  brand_id: string | null;
  key: string;
  name: string;
  responsibility: string;
  system_prompt: string;
  tier: "fast" | "strong";
  independent_of: string | null;
  temperature: number;
  needs_personal_knowledge: boolean;
  enabled: boolean;
  sort_order: number;
};

export default async function AgentsPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data, error } = await supabase.from("ai_agents").select("*").or(`brand_id.is.null,brand_id.eq.${brand.id}`).order("sort_order");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as AgentRow[];
  const keys = [...new Set(rows.map((r) => r.key))];
  const agents = keys.map((key) => {
    const own = rows.find((r) => r.key === key && r.brand_id === brand.id);
    return { agent: own ?? rows.find((r) => r.key === key)!, customised: Boolean(own) };
  });
  const isOwner = brand.role === "owner";

  // Enabled models across every enabled provider, offered as routing choices.
  type ModelJoin = {
    id: string;
    model_id: string;
    family: string;
    tier: "fast" | "strong";
    input_cost_per_mtok: number | null;
    output_cost_per_mtok: number | null;
    ai_providers: { name: string; enabled: boolean } | { name: string; enabled: boolean }[] | null;
  };
  const { data: modelRows } = await supabase
    .from("ai_models")
    .select("id, model_id, family, tier, input_cost_per_mtok, output_cost_per_mtok, ai_providers!inner(name, enabled)")
    .eq("enabled", true);
  // Paid models run only while the brand's monthly AI budget has money left.
  const { data: budgetRow } = await supabase.from("brands").select("ai_monthly_budget_usd").eq("id", brand.id).maybeSingle();
  const budgetUsd = Number((budgetRow as { ai_monthly_budget_usd?: number | null } | null)?.ai_monthly_budget_usd ?? 0) || 0;
  const routeModels: RouteModel[] = ((modelRows ?? []) as ModelJoin[])
    .map((r) => {
      const prov = Array.isArray(r.ai_providers) ? r.ai_providers[0] : r.ai_providers;
      return prov && prov.enabled
        ? { id: r.id, label: r.model_id, family: r.family, tier: r.tier, provider: prov.name, paid: Number(r.input_cost_per_mtok) > 0 || Number(r.output_cost_per_mtok) > 0 }
        : null;
    })
    .filter((m): m is RouteModel => m !== null)
    .sort(
      (a, b) =>
        (a.tier === "strong" ? 0 : 1) - (b.tier === "strong" ? 0 : 1) ||
        a.provider.localeCompare(b.provider) ||
        a.label.localeCompare(b.label),
    );

  // Deactivated providers: their models are not offered here (the gateway
  // does not use them either).
  const { data: offRows } = await supabase.from("ai_providers").select("name").eq("enabled", false).order("name");
  const offProviders = ((offRows ?? []) as { name: string }[]).map((p) => p.name);

  // Existing per-agent routes, if the table has been migrated.
  const routesReady = await tableReady(supabase, "agent_routes");
  const routesByAgent: Record<string, string[]> = {};
  if (routesReady) {
    const { data: routeRows } = await supabase
      .from("agent_routes")
      .select("agent_key, model_id, position")
      .eq("brand_id", brand.id)
      .order("position", { ascending: true });
    for (const r of routeRows ?? []) (routesByAgent[r.agent_key as string] ??= []).push(r.model_id as string);
  }

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">AI Gateway</h1>
      <AiNav current="/ai/agents" />
      <Flash {...flash} />
      <p className="hint mb-4">
        Each agent has one responsibility and always receives {brand.name}&apos;s approved Brand Constitution, pillars
        and (where needed) verified personal knowledge. If that context is missing, the agent does not run.
      </p>
      {offProviders.length > 0 && (
        <p className="hint mb-4">
          Not shown: the models of {offProviders.join(", ")} (deactivated under AI Gateway → Providers). They return to each agent&apos;s
          order when the provider is activated again.
        </p>
      )}
      {isOwner && routesReady && routeModels.length > 0 && (
        <form action={putModelFirstEverywhere} className="card mb-4 flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <label className="label" htmlFor="first_everywhere">Put one model first for every agent</label>
            <select id="first_everywhere" name="model_id" className="input" defaultValue={routeModels.find((m) => m.label === "claude-opus-5-5")?.id ?? routeModels[0].id}>
              {routeModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.provider}
                  {m.paid ? ", paid" : ", free"})
                </option>
              ))}
            </select>
          </div>
          <button className="btn-secondary">Put it first everywhere</button>
          <p className="hint w-full">
            Moves the model to the top of every agent&apos;s order; the models already listed stay after it, and the automatic ones after
            those. A paid model is used only while the monthly AI budget has money left
            {budgetUsd > 0 ? ` (now $${budgetUsd} a month).` : "; the budget is $0 now, so a paid model would be skipped."}
          </p>
        </form>
      )}
      <ul className="space-y-3">
        {agents.map(({ agent, customised }) => (
          <li key={agent.key} className="card">
            <details>
              <summary className="cursor-pointer">
                <span className="font-semibold">{agent.name}</span>
                <span className="badge ml-2">{agent.tier === "strong" ? "Strong model" : "Fast model"}</span>
                {customised && <span className="badge ml-1">Customised for this brand</span>}
                {!agent.enabled && <span className="badge ml-1">Disabled</span>}
                <span className="hint mt-1 block">{agent.responsibility}</span>
              </summary>
              <form action={saveAgentOverride} className="mt-4 space-y-3">
                <input type="hidden" name="key" value={agent.key} />
                <div>
                  <label className="label" htmlFor={`prompt_${agent.key}`}>Instructions</label>
                  <textarea className="input" id={`prompt_${agent.key}`} name="system_prompt" rows={6} defaultValue={agent.system_prompt} readOnly={!isOwner} />
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="label" htmlFor={`tier_${agent.key}`}>Model tier</label>
                    <select className="input w-32" id={`tier_${agent.key}`} name="tier" defaultValue={agent.tier} disabled={!isOwner}>
                      <option value="strong">Strong</option>
                      <option value="fast">Fast</option>
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor={`temp_${agent.key}`}>Creativity (0 to 2)</label>
                    <input className="input w-28" id={`temp_${agent.key}`} name="temperature" type="number" min={0} max={2} step="0.1" defaultValue={Number(agent.temperature)} disabled={!isOwner} />
                  </div>
                  <label className="flex items-center gap-2 pb-2 text-sm">
                    <input type="checkbox" name="enabled" defaultChecked={agent.enabled} disabled={!isOwner} /> Enabled
                  </label>
                </div>
                <p className="hint">
                  {agent.needs_personal_knowledge ? "Receives verified personal knowledge." : "Does not receive personal knowledge."}
                  {agent.independent_of ? ` Runs on a different model family from the ${agent.independent_of}.` : ""}
                </p>
                {isOwner && <button className="btn-secondary">Save for {brand.name}</button>}
              </form>
              {isOwner && customised && (
                <form action={resetAgent} className="mt-2">
                  <input type="hidden" name="key" value={agent.key} />
                  <button className="text-sm font-medium text-danger">Reset to default instructions</button>
                </form>
              )}
              {isOwner &&
                (routesReady ? (
                  <AgentRouteEditor agentKey={agent.key} agentTier={agent.tier} models={routeModels} initial={routesByAgent[agent.key] ?? []} budgetUsd={budgetUsd} />
                ) : (
                  <p className="hint mt-4 rounded-lg border border-border bg-bg/40 p-3">
                    Per-agent model routing is available once migration <code>0018_agent_routes</code> has been applied.
                  </p>
                ))}
              {isOwner && <AgentTrial agentKey={agent.key} />}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
