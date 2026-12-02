import type { Metadata } from "next";
import Link from "@/components/app-link";
import { checkVoiceEngines, runSelfTest } from "@/app/system-actions";
import { Flash } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { runSystemCheck } from "@/lib/system-check";
import { proofSummary, STAGES, STATE_LABEL, tally, verdict, type CheckState } from "@/lib/system-check-core";

export const metadata: Metadata = { title: "System check" };
// One model is asked a question in the deep check, which can take a while.
export const maxDuration = 120;

const BADGE: Record<CheckState, string> = {
  ok: "border-accent text-accent",
  attention: "border-warn text-warn",
  problem: "border-danger text-danger",
  off: "text-muted",
};
const MARK: Record<CheckState, string> = { ok: "✓", attention: "!", problem: "✕", off: "–" };

export default async function SystemCheckPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; deep?: string }> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  const deep = params.deep === "1";

  if (brand.role !== "owner") {
    return (
      <div className="max-w-3xl">
        <h1 className="mb-4 text-2xl font-bold">System check</h1>
        <p className="card hint">Only the brand owner can run the system check.</p>
      </div>
    );
  }
  if (!adminConfigured()) {
    return (
      <div className="max-w-3xl">
        <h1 className="mb-4 text-2xl font-bold">System check</h1>
        <p role="alert" className="card border-danger text-sm text-danger">
          The server is missing SUPABASE_SECRET_KEY, so no background work can run and nothing can be checked. Add the Supabase secret key
          in Vercel → Settings → Environment Variables, then redeploy.
        </p>
      </div>
    );
  }

  const admin = createAdminClient();
  const { data: row } = await admin.from("brands").select("id, name, created_by, timezone").eq("id", brand.id).maybeSingle();
  const report = await runSystemCheck(admin, (row ?? { id: brand.id, name: brand.name, created_by: "", timezone: brand.timezone }) as { id: string; name: string; created_by: string; timezone: string | null }, { deep });
  const result = verdict(report.checks);
  const counts = tally(report.checks);
  const tone = result.tone === "ok" ? "border-accent" : result.tone === "attention" ? "border-warn" : "border-danger";

  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">System check</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/system-check" className="btn-secondary min-h-9 px-3">Check again</Link>
          <Link href="/system-check?deep=1" className="btn-secondary min-h-9 px-3">Test an AI model now</Link>
        </div>
      </div>
      <Flash error={params.error} notice={params.notice} />

      <section className={`card mb-6 ${tone}`} aria-live="polite">
        <p className="text-lg font-semibold">{result.text}</p>
        <p className="hint mt-1">
          {report.brand} · {counts.ok} working · {counts.attention} need attention · {counts.problem} not working · {counts.off} optional, not set up.
          Checked just now; this page looks at the live system every time it is opened.
        </p>
      </section>

      <section className="card mb-6">
        <h2 className="text-lg font-semibold">From a written post to a published one</h2>
        <p className="hint mt-1">{proofSummary(report.proofs)}</p>
        <ol className="mt-3 space-y-2">
          {report.proofs.map((proof, index) => (
            <li key={proof.label} className="flex items-start gap-3 text-sm">
              <span aria-hidden className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${proof.done ? "border-accent text-accent" : "border-border text-muted"}`}>
                {proof.done ? "✓" : index + 1}
              </span>
              <span>
                <span className="font-medium">{proof.label}</span>
                <span className="sr-only">{proof.done ? " (done)" : " (not yet)"}</span>
                <span className="text-muted"> · {proof.detail}</span>{" "}
                {proof.href && !proof.done && <Link href={proof.href} className="font-medium text-accent">Open</Link>}
              </span>
            </li>
          ))}
        </ol>
        <form action={runSelfTest} className="mt-4 border-t border-border pt-4">
          <button className="btn">Run the start-to-end test</button>
          <p className="hint mt-2">
            Makes one real video post and one real carousel from the ready-made library, which needs no AI model, and edits a sample
            raw recording (with a false start, a repeated sentence and long pauses) into a short. Each is made by the same workers
            as any other post, with your watermark and music, and then waits for your approval in Posts. Nothing is published. It
            takes about five minutes; press “Check again” to watch the steps turn green. You can keep, edit or delete the posts
            afterwards.
          </p>
        </form>
        <form action={checkVoiceEngines} className="mt-4 border-t border-border pt-4">
          <button className="btn-secondary">Check the voice engines</button>
          <p className="hint mt-2">
            Asks the worker to install every voice engine (the built-in voice, the second engine, the Hindi and Hinglish voice and
            the safety net) and record a sentence with each. It also says whether copying your own voice is set up. It takes
            about five minutes; then press “Check again” and look under “5. Writing, voice, video and slides”.
          </p>
        </form>
      </section>

      {STAGES.map((stage) => {
        const checks = report.checks.filter((c) => c.stage === stage.id);
        if (checks.length === 0) return null;
        return (
          <section key={stage.id} className="card mb-6">
            <h2 className="text-lg font-semibold">{stage.title}</h2>
            <p className="hint mt-1">{stage.about}</p>
            <ul className="mt-3 divide-y divide-border">
              {checks.map((check) => (
                <li key={check.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{check.label}</span>
                    <span className={`badge ${BADGE[check.state]}`}>
                      <span aria-hidden>{MARK[check.state]} </span>
                      {STATE_LABEL[check.state]}
                    </span>
                  </div>
                  <p className="mt-1 text-sm">{check.detail}</p>
                  {check.fix && (check.state === "attention" || check.state === "problem" || check.state === "off") && (
                    <p className="mt-1 text-sm">
                      <span className="font-medium">{check.state === "off" ? "To set up: " : "What to do: "}</span>
                      {check.fix}
                    </p>
                  )}
                  {check.href && check.href !== "/system-check" && (
                    <Link href={check.href} className="mt-1 inline-block text-sm font-medium text-accent">
                      Open this part of the app
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <p className="hint">
        “Test an AI model now” sends one very small request to your models, best first, and reports which one answered. Everything else
        on this page only reads. The same check is available to the workers at <code>/api/cron/system-check</code> with the worker password.
      </p>
    </div>
  );
}
