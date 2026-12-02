import type { Metadata } from "next";
import Link from "@/components/app-link";
import { addProvider, saveAiSettings, testAllModels } from "@/app/ai-actions";
import { AiNav } from "@/components/ai-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand, getUser } from "@/lib/brand";
import { PROVIDER_PRESETS } from "@/lib/ai/presets";
import { adminConfigured } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { readAiTask } from "@/lib/ai-task";
import { isRunning } from "@/lib/ai-task-core";
import { AiTaskStatus } from "@/components/ai-task-status";
import { ProviderSwitch } from "@/components/provider-switch";
import { WorkerSwitch } from "@/components/worker-switch";
import { writerOrder } from "@/lib/content/batch-core";

export const metadata: Metadata = { title: "AI Gateway" };
// "Test every model now" asks each model in turn, which can take a minute.
// "Test every model now" keeps working after the page has answered.
export const maxDuration = 300;

type ProviderRow = {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  secret_id: string | null;
  requests_per_day: number | null;
  last_status: string | null;
  last_error: string | null;
  ai_models: { enabled: boolean; tier: string }[];
};
type CallRow = { provider_id: string | null; status: string; cost_usd: number; created_at: string; degraded: boolean };

export default async function AiPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const modelTest = await readAiTask(supabase, brand.id, "model_test");
  const modelTestRunning = isRunning(modelTest, new Date());
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const dayStart = new Date(new Date().setUTCHours(0, 0, 0, 0));

  const [providersResult, callsResult, settings] = await Promise.all([
    supabase
      .from("ai_providers")
      .select("id, name, enabled, priority, secret_id, requests_per_day, last_status, last_error, ai_models(enabled, tier)")
      .order("priority"),
    supabase.from("ai_calls").select("provider_id, status, cost_usd, created_at, degraded").gte("created_at", monthStart.toISOString()),
    supabase.from("brands").select("ai_monthly_budget_usd, ai_paused").eq("id", brand.id).single(),
  ]);
  if (providersResult.error) throw new Error(providersResult.error.message);
  const providers = (providersResult.data ?? []) as ProviderRow[];
  const calls = (callsResult.data ?? []) as CallRow[];
  const added = new Set(providers.map((p) => p.name));
  const spend = calls.reduce((sum, c) => sum + Number(c.cost_usd), 0);
  const ok = calls.filter((c) => c.status === "ok").length;
  const failed = calls.filter((c) => c.status === "error" || c.status === "rate_limited").length;
  // Who writes the posts, in order: the providers ready now, the GitHub
  // worker, and the no-AI fallbacks.
  const { readWritingMode } = await import("@/lib/content/batch");
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [writing, workerWrote] = await Promise.all([
    readWritingMode(supabase, brand.id),
    supabase.from("content_items").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).like("quality_summary", "Written by the open model on the video worker%").gte("updated_at", weekAgo),
  ]);
  const readyNames = providers.filter((p) => p.enabled && p.secret_id && p.ai_models.some((m) => m.enabled)).map((p) => p.name);
  // What is resting now after a limit or a failure (skipped until the time shown).
  const { readRests } = await import("@/lib/ai/gateway");
  const { untilText } = await import("@/lib/ai/limits");
  const user = await getUser();
  const rests = await readRests(supabase, user.id).catch(() => null);
  const restingModels = (providerId: string) => [...(rests?.models.entries() ?? [])].filter(([k]) => k.startsWith(`${providerId}::`)).map(([k, r]) => ({ model: k.split("::")[1], rest: r }));
  const order = writerOrder(writing, readyNames);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">AI Gateway</h1>
      <AiNav current="/ai" />
      <Flash {...flash} />
      {!adminConfigured() && (
        <div role="alert" className="mb-4 rounded-lg border border-warn px-4 py-3 text-sm">
          The server is missing the Supabase secret key (SUPABASE_SECRET_KEY), so providers can be set up but no AI
          call can run yet. Add it to the deployment&apos;s environment variables.
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="card">
          <p className="hint">Calls this month</p>
          <p className="mt-1 text-2xl font-bold">{ok}</p>
          <p className="hint">{failed} failed or rate-limited</p>
        </div>
        <div className="card">
          <p className="hint">Cost this month (actual)</p>
          <p className="mt-1 text-2xl font-bold">${spend.toFixed(2)}</p>
          <p className="hint">budget ${Number(settings.data?.ai_monthly_budget_usd ?? 0).toFixed(2)}</p>
        </div>
        <div className="card">
          <p className="hint">Status</p>
          <p className="mt-1 text-2xl font-bold">{settings.data?.ai_paused ? "Paused" : "Active"}</p>
          <p className="hint">for {brand.name}</p>
        </div>
      </div>

      <section className="card mb-6">
        <h2 className="mb-1 text-lg font-semibold">Who writes your posts, in order</h2>
        <p className="hint mb-3">If one cannot write a post, the next one does. Every post still waits for your approval before anything is published.</p>
        <ol className="space-y-2">
          {order.map((step, i) => (
            <li key={step.key} className={`flex gap-3 ${step.on ? "" : "opacity-60"}`}>
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${step.on ? "bg-accent text-accent-text" : "bg-surface-2 text-muted"}`}>{i + 1}</span>
              <span className="min-w-0 text-sm">
                <span className="font-medium">{step.title}</span>
                {!step.on && <span className="badge ml-2">Off</span>}
                <span className="hint block">{step.detail}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="hint mt-3">
          The first choice (AI providers or you) is set in <Link href="/settings#writing" className="text-accent hover:underline">Settings → How posts are written</Link>.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">Providers</h2>
        {providers.length === 0 ? (
          <p className="hint card">No providers yet. Add one below, save its API key, then choose which models to use.</p>
        ) : (
          <ul className="space-y-2">
            {providers.map((p) => {
              const today = calls.filter((c) => c.provider_id === p.id && new Date(c.created_at) >= dayStart).length;
              const enabledModels = p.ai_models.filter((m) => m.enabled);
              const ready = p.enabled && p.secret_id && enabledModels.length > 0;
              return (
                <li key={p.id} className={`card flex flex-wrap items-center justify-between gap-3 ${p.enabled ? "" : "opacity-70"}`}>
                  <div>
                    <h3 className="font-semibold">
                      {p.name}{" "}
                      {p.enabled ? <span className="badge ml-1">{ready ? "Ready" : "Not ready"}</span> : <span className="badge ml-1 border-warn text-warn">Deactivated</span>}
                      {rests?.providers.get(p.id) ? (
                        <span className="badge ml-1 border-warn text-warn">Resting {untilText(rests.providers.get(p.id)!.until, brand.timezone ?? "Asia/Kolkata")}</span>
                      ) : (
                        <>
                          {p.last_status === "error" && <span className="badge ml-1 border-danger text-danger">Last call failed</span>}
                          {p.last_status === "rate_limited" && <span className="badge ml-1 border-warn text-warn">Rate limited</span>}
                        </>
                      )}
                    </h3>
                    {rests?.providers.get(p.id) && <p className="hint">Skipped {untilText(rests.providers.get(p.id)!.until, brand.timezone ?? "Asia/Kolkata")}: {rests.providers.get(p.id)!.reason}. The other providers carry on.</p>}
                    {!rests?.providers.get(p.id) && restingModels(p.id).length > 0 && (
                      <p className="hint">
                        Resting: {restingModels(p.id).slice(0, 4).map(({ model, rest }) => `${model} ${untilText(rest.until, brand.timezone ?? "Asia/Kolkata")} (${rest.reason})`).join("; ")}
                        {restingModels(p.id).length > 4 ? `; and ${restingModels(p.id).length - 4} more` : ""}. Its other models carry on.
                      </p>
                    )}
                    <p className="hint">
                      Priority {p.priority} · {p.secret_id ? "key saved" : "no key"} · {enabledModels.length} models on (
                      {enabledModels.filter((m) => m.tier === "strong").length} strong) · {today}
                      {p.requests_per_day ? ` of ${p.requests_per_day}` : ""} requests today
                    </p>
                    {!p.enabled && <p className="hint">Its models are off and no agent uses them. Activate to switch the same models back on.</p>}
                    {p.enabled && !ready && (
                      <p className="hint">
                        Needs: {[!p.secret_id && "an API key", enabledModels.length === 0 && "at least one model switched on"]
                          .filter(Boolean)
                          .join(", ")}
                        .
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {brand.role === "owner" && <ProviderSwitch id={p.id} name={p.name} active={p.enabled} />}
                    <Link href={`/ai/providers/${p.id}`} className="btn-secondary">Manage</Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className={`card mt-2 flex flex-wrap items-center justify-between gap-3 ${writing.worker ? "" : "opacity-70"}`}>
          <div>
            <h3 className="font-semibold">
              GitHub worker (open model){" "}
              {writing.worker ? <span className="badge ml-1">Ready</span> : <span className="badge ml-1 border-warn text-warn">Deactivated</span>}
            </h3>
            <p className="hint">
              Free · no key · no limit · writes once a night · {workerWrote.count ?? 0} post{(workerWrote.count ?? 0) === 1 ? "" : "s"} written in the last 7 days
            </p>
            <p className="hint">
              An open model (Qwen 2.5, 7B) on the free GitHub computer that also makes your videos. It cannot be asked instantly like the providers
              above, so it works on its own: each night it writes English posts due within 7 days that still have no words. Slower and plainer than the
              big models; good as a backup that never runs out.
            </p>
          </div>
          {brand.role === "owner" && <WorkerSwitch active={writing.worker} />}
        </div>
      </section>

      {brand.role === "owner" && (
        <section className="card mb-6">
          <h2 className="mb-2 font-semibold">When a model fails</h2>
          <p className="hint">
            Every task has an ordered list of models. If one fails, the next is tried, across all your providers, and each failure is read
            for what it means. A provider that reports its daily allowance used up (OpenRouter&apos;s free models, NVIDIA), a refused key or
            no credits rests as a whole: none of its models is tried until the time it gives (shown above as Resting until …). A model that
            hits its own limit (Groq, Cerebras, Gemini), is overloaded or too slow rests on its own, longer each time in a row, while the
            provider&apos;s other models carry on. An answer that says no requests are left starts the rest before anything is refused. When
            the time is up, the next task tries it again; saving a new key ends a rest at once. If no model at all answers, a post comes
            from your evergreen bank or the ready-made library, so the schedule is never empty.
          </p>
          <div className="mt-3">
            <AiTaskStatus task={modelTest} />
          </div>
          <form action={testAllModels} className="mt-3">
            <button className="btn-secondary" disabled={modelTestRunning}>{modelTestRunning ? "Testing the models…" : "Test every model now"}</button>
            <p className="hint mt-2">
              Asks every switched-on model one word and shows which answered and how fast. It takes up to a minute. Paid models are
              included only when the monthly budget below is above $0.
            </p>
          </form>
        </section>
      )}

      <section className="card mb-6">
        <h2 className="mb-2 font-semibold">Add a provider</h2>
        <form action={addProvider} className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <label className="label" htmlFor="preset">Provider</label>
            <select className="input" id="preset" name="preset">
              {PROVIDER_PRESETS.filter((p) => p.id === "custom" || !added.has(p.name)).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <button className="btn">Add</button>
        </form>
        <p className="hint mt-2">Every provider here has a free tier. Lower priority numbers are tried first.</p>
      </section>

      <section className="card">
        <h2 className="mb-2 font-semibold">Spending limit for {brand.name}</h2>
        <form action={saveAiSettings} className="space-y-3">
          <div className="max-w-xs">
            <label className="label" htmlFor="budget">Monthly budget (USD)</label>
            <input
              className="input"
              id="budget"
              name="budget"
              type="number"
              min={0}
              step="0.01"
              defaultValue={Number(settings.data?.ai_monthly_budget_usd ?? 0)}
              disabled={brand.role !== "owner"}
            />
            <p className="hint mt-1">At 0, only free models run. Paid models stop when the budget is reached.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="paused" defaultChecked={settings.data?.ai_paused ?? false} disabled={brand.role !== "owner"} />
            Pause all AI work for this brand
          </label>
          {brand.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>
    </div>
  );
}
