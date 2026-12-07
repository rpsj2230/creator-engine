/**
 * Tells the app's CPU guard what Vercel's Usage page shows, or, with nothing
 * typed, shows where the guard stands (src/lib/cpu-guard-core.ts).
 *
 * Run from GitHub: Actions → vercel-usage → Run workflow.
 * Env:  NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY,
 *       [CPU_USED] e.g. "1h 25m" (Vercel → Usage → Fluid Active CPU, this month)
 *       [CPU_CYCLE_ENDS] "YYYY-MM-DD" or "YYYY-MM-DD HH:MM" (India time), when the month resets
 *       [CPU_ALLOWANCE] e.g. "4h", only when the plan changes
 *       [BRAND_TIMEZONE] for showing times (India by default)
 * Prints no keys or addresses: GitHub's logs of a public repository are public.
 */
import { CPU_THRESHOLDS, formatCpu, formatReset, parseCycleEnd, parseGuardState, parseUsageText, stageName, usedPercent } from "../src/lib/cpu-guard-core";

const zone = process.env.BRAND_TIMEZONE || "Asia/Kolkata";

function fail(message: string): never {
  console.error(`::error::${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY ?? "";
  if (!url || !key) fail("Add the SUPABASE_URL and SUPABASE_SECRET_KEY repository secrets.");

  const usedText = (process.env.CPU_USED ?? "").trim();
  const endsText = (process.env.CPU_CYCLE_ENDS ?? "").trim();
  const allowanceText = (process.env.CPU_ALLOWANCE ?? "").trim();
  const used = usedText ? parseUsageText(usedText) : null;
  if (usedText && used === null) fail(`"used" must look like 1h 25m, 45m or 2.5h.`);
  const ends = endsText ? parseCycleEnd(endsText, "Asia/Kolkata") : null;
  if (endsText && ends === null) fail(`"cycle_ends" must be a date (YYYY-MM-DD), optionally with a time (YYYY-MM-DD HH:MM, India time).`);
  if (ends && (ends.getTime() <= Date.now() || ends.getTime() > Date.now() + 32 * 86_400_000)) fail(`"cycle_ends" must be within the next 32 days.`);
  const allowance = allowanceText ? parseUsageText(allowanceText) : null;
  if (allowanceText && (allowance === null || allowance < 60_000)) fail(`"allowance" must look like 4h.`);

  const writing = used !== null || ends !== null || allowance !== null;
  const res = await fetch(`${url}/rest/v1/rpc/${writing ? "set_cpu_reading" : "cpu_guard_state"}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(writing ? { p_used_ms: used, p_cycle_end: ends?.toISOString() ?? null, p_allowance_ms: allowance } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) fail("The CPU guard is not in the database yet: run supabase/migrations/0038_cpu_guard.sql in Supabase → SQL Editor.");
  if (!res.ok) fail(`The database refused (${res.status}): ${(await res.text()).replace(/https?:\/\/\S+/g, "[address]").slice(0, 300)}`);
  const state = parseGuardState(await res.json());
  if (!state) fail("The database's answer was not the guard's state.");

  if (writing) console.log("Saved.");
  console.log(`This month: ${formatCpu(state.usedMs)} of ${formatCpu(state.allowanceMs)} used (${usedPercent(state)}%).`);
  console.log(`  Measured by the app: ${formatCpu(state.measuredMs)}.${state.readingMs !== null ? ` Your last reading of Vercel's figure: ${formatCpu(state.readingMs)} (${formatReset(state.readingAt, zone)}).` : " No reading of Vercel's figure yet."}`);
  console.log(`  The month resets ${formatReset(state.cycleEnd, zone)}.`);
  console.log(`  Stage: ${stageName(state.stage)}.`);
  const steps = [...CPU_THRESHOLDS].reverse().map(([stage, share]) => `${Math.round(share * 100)}% ${stageName(stage)}`).join(", ");
  console.log(`  Steps: ${steps}.`);
}

main().catch((error) => fail(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "[address]") : "failed"));
