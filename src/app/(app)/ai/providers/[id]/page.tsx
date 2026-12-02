import type { Metadata } from "next";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { DetailNav } from "@/components/detail-nav";
import { deleteProvider, saveProviderKey, syncModels, testModelAction, tidyModelsAction, updateModels, updateProvider } from "@/app/ai-actions";
import { Flash, type FlashParams } from "@/components/flash";
import { PROVIDER_PRESETS } from "@/lib/ai/presets";
import { ProviderSwitch } from "@/components/provider-switch";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "AI provider" };

type ModelRow = {
  priority: number;
  id: string;
  model_id: string;
  tier: "fast" | "strong";
  family: string;
  enabled: boolean;
  input_cost_per_mtok: number;
  output_cost_per_mtok: number;
};

export default async function ProviderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: FlashParams;
}) {
  const { id } = await params;
  const flash = await searchParams;
  const supabase = await createClient();
  const [{ data: provider }, { data: allProviders }] = await Promise.all([
    supabase.from("ai_providers").select("*").eq("id", id).maybeSingle(),
    // Previous / next, in the order of the AI Gateway page.
    supabase.from("ai_providers").select("id, name").order("priority").limit(100),
  ]);
  if (!provider) notFound();
  const providerNav = ((allProviders ?? []) as { id: string; name: string }[]).map((p) => ({ href: `/ai/providers/${p.id}`, title: p.name }));
  const { data: modelData } = await supabase.from("ai_models").select("*").eq("provider_id", id).order("model_id");
  const models = ((modelData ?? []) as ModelRow[]).sort(
    (a, b) =>
      Number(b.tier === "strong") - Number(a.tier === "strong") ||
      (a.priority ?? 100) - (b.priority ?? 100) ||
      Number(b.enabled) - Number(a.enabled) ||
      a.model_id.localeCompare(b.model_id),
  );
  const preset = PROVIDER_PRESETS.find((p) => p.name === provider.name);

  return (
    <div>
      <Link href="/ai" className="hint">← AI Gateway</Link>
      <div className="mt-2">
        <DetailNav current={`/ai/providers/${id}`} items={providerNav} name="AI providers" />
      </div>
      <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">
          {provider.name}
          {!provider.enabled && <span className="badge ml-2 border-warn text-warn align-middle text-sm">Deactivated</span>}
        </h1>
        <ProviderSwitch id={id} name={provider.name} active={provider.enabled} />
      </div>
      <Flash {...flash} />
      {!provider.enabled && (
        <p className="mb-4 rounded-lg border border-warn px-4 py-3 text-sm">
          {provider.name} is deactivated: its models are switched off, no agent uses them, and the Agents page does not show them. Activate
          it to switch the same models back on, in every agent&apos;s order as before.
        </p>
      )}
      {provider.last_error && (
        <p className="mb-4 rounded-lg border border-border px-4 py-3 text-sm">
          <span className="font-semibold">Last error:</span> {provider.last_error}
        </p>
      )}

      <section className="card mb-6">
        <h2 className="mb-1 font-semibold">1. API key</h2>
        <p className="hint mb-3">
          {provider.secret_id ? "A key is saved. Enter a new one to replace it." : "No key saved yet."} Keys are stored
          encrypted, used only on the server, and never shown again.
          {preset?.key_url && (
            <>
              {" "}Get a key at{" "}
              <a className="font-semibold text-accent" href={preset.key_url} target="_blank" rel="noreferrer">
                {new URL(preset.key_url).hostname}
              </a>.
            </>
          )}
        </p>
        <form action={saveProviderKey} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={id} />
          <div className="min-w-64 flex-1">
            <label className="label" htmlFor="api_key">API key</label>
            <input className="input" id="api_key" name="api_key" type="password" autoComplete="off" required minLength={8} />
          </div>
          <button className="btn">Save key</button>
        </form>
      </section>

      <section className="card mb-6">
        <h2 className="mb-3 font-semibold">2. Settings</h2>
        <form action={updateProvider} className="space-y-3">
          <input type="hidden" name="id" value={id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="name">Name</label>
              <input className="input" id="name" name="name" defaultValue={provider.name} required />
            </div>
            <div>
              <label className="label" htmlFor="priority">Priority (lower is tried first)</label>
              <input className="input" id="priority" name="priority" type="number" min={0} max={1000} defaultValue={provider.priority} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="base_url">API address</label>
            <input className="input font-mono" id="base_url" name="base_url" defaultValue={provider.base_url} required />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="rpm">Requests per minute limit</label>
              <input className="input" id="rpm" name="requests_per_minute" type="number" min={1} defaultValue={provider.requests_per_minute ?? ""} />
            </div>
            <div>
              <label className="label" htmlFor="rpd">Requests per day limit</label>
              <input className="input" id="rpd" name="requests_per_day" type="number" min={1} defaultValue={provider.requests_per_day ?? ""} />
            </div>
          </div>
          <p className="hint">The gateway stops using this provider when a limit is reached, so free quotas are never exceeded. Leave blank for no limit.</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="allow_personal_data" defaultChecked={provider.allow_personal_data} className="mt-1" />
            <span>
              May receive my personal knowledge
              <span className="hint block">Leave off for providers whose free tier may use prompts for training.</span>
            </span>
          </label>
          {provider.notes && <p className="hint">Note: {provider.notes}</p>}
          <button className="btn-secondary">Save settings</button>
        </form>
      </section>

      <section className="card mb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">3. Models ({models.filter((m) => m.enabled).length} on of {models.length})</h2>
          <div className="flex flex-wrap gap-2">
            <form action={syncModels}>
              <input type="hidden" name="id" value={id} />
              <button className="btn-secondary">Load model list</button>
            </form>
            {models.length > 0 && (
              <form action={tidyModelsAction}>
                <input type="hidden" name="id" value={id} />
                <button className="btn-secondary">Keep only strong free models</button>
              </form>
            )}
          </div>
        </div>
        {models.length === 0 ? (
          <p className="hint">Save a key, then load the model list.</p>
        ) : (
          <>
            <p className="hint mb-3">
              Switch on the models to use. Mark the most capable ones as strong, and set Priority (lower = tried first). Research, scripts and reviews only use
              strong models. Cost is per million tokens; leave at 0 for free models.
            </p>
            <form action={updateModels}>
              <input type="hidden" name="provider_id" value={id} />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-1 pr-2 font-medium">On</th>
                      <th className="py-1 pr-2 font-medium">Model</th>
                      <th className="py-1 pr-2 font-medium">Tier</th>
                      <th className="py-1 pr-2 font-medium">Priority</th>
                      <th className="py-1 pr-2 font-medium">Family</th>
                      <th className="py-1 pr-2 font-medium">Input $</th>
                      <th className="py-1 font-medium">Output $</th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((m) => (
                      <tr key={m.id} className="border-t border-border">
                        <td className="py-1 pr-2">
                          <input type="checkbox" name={`enabled_${m.id}`} defaultChecked={m.enabled} aria-label={`Use ${m.model_id}`} />
                        </td>
                        <td className="py-1 pr-2 font-mono text-xs">{m.model_id}</td>
                        <td className="py-1 pr-2">
                          <select className="input w-24 py-1" name={`tier_${m.id}`} defaultValue={m.tier} aria-label={`Tier for ${m.model_id}`}>
                            <option value="fast">Fast</option>
                            <option value="strong">Strong</option>
                          </select>
                        </td>
                        <td className="py-1 pr-2">
                          <input className="input w-20 py-1" name={`priority_${m.id}`} type="number" min={0} max={1000} defaultValue={m.priority ?? 100} aria-label={`Priority for ${m.model_id}`} />
                        </td>
                        <td className="py-1 pr-2">
                          <input className="input w-28 py-1" name={`family_${m.id}`} defaultValue={m.family} aria-label={`Family of ${m.model_id}`} />
                        </td>
                        <td className="py-1 pr-2">
                          <input className="input w-20 py-1" name={`in_${m.id}`} type="number" min={0} step="0.01" defaultValue={Number(m.input_cost_per_mtok)} aria-label={`Input cost of ${m.model_id}`} />
                        </td>
                        <td className="py-1">
                          <input className="input w-20 py-1" name={`out_${m.id}`} type="number" min={0} step="0.01" defaultValue={Number(m.output_cost_per_mtok)} aria-label={`Output cost of ${m.model_id}`} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button className="btn mt-3">Save models</button>
            </form>
          </>
        )}
      </section>

      {models.some((m) => m.enabled) && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">4. Test a model</h2>
          <form action={testModelAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="provider_id" value={id} />
            <div className="min-w-56 flex-1">
              <label className="label" htmlFor="model_id">Model</label>
              <select className="input" id="model_id" name="model_id">
                {models.filter((m) => m.enabled).map((m) => (
                  <option key={m.id} value={m.id}>{m.model_id}</option>
                ))}
              </select>
            </div>
            <button className="btn-secondary">Send test request</button>
          </form>
          <p className="hint mt-2">Sends one very small request and counts it against today&apos;s quota.</p>
        </section>
      )}

      <form action={deleteProvider}>
        <input type="hidden" name="id" value={id} />
        <button className="text-sm font-medium text-danger">Remove this provider and delete its key</button>
      </form>
    </div>
  );
}
