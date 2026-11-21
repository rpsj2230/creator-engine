import type { Metadata } from "next";
import { resetAgent, saveAgentOverride } from "@/app/ai-actions";
import { AgentTrial } from "@/components/agent-trial";
import { AiNav } from "@/components/ai-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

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

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">AI Gateway</h1>
      <AiNav current="/ai/agents" />
      <Flash {...flash} />
      <p className="hint mb-4">
        Each agent has one responsibility and always receives {brand.name}&apos;s approved Brand Constitution, pillars
        and (where needed) verified personal knowledge. If that context is missing, the agent does not run.
      </p>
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
              {isOwner && <AgentTrial agentKey={agent.key} />}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
