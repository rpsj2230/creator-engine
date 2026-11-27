import "server-only";
import { machineOrder } from "./app-addresses";
import { readAppAddresses } from "./app-addresses-server";
import { adminConfigured, createAdminClient } from "./supabase/admin";
import { APP_AGENT } from "./system-check-core";
import { activeRunsRequest, appBase, dispatchProblem, dispatchRequest, dispatchTarget, latestRunRequest, RENDER_WORKFLOW } from "./worker-dispatch-core";

export type StartResult = { started: boolean; reason?: string };

// Whether the app can start the render worker itself.
export function renderDispatchConfigured(): boolean {
  return dispatchTarget(process.env) !== null;
}

async function quick(url: string, init: RequestInit, ms: number): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms), cache: "no-store" });
}

// Asks GitHub to start the render workflow (videos and slide images) now. It is
// skipped when a run is already waiting — that run will pick the new work up —
// and it never throws: without a token, or if GitHub refuses, the work simply
// waits for the timer as before.
// Starts another workflow of this repository (for example the open-model
// writer), when a GitHub token is set. Never throws.
export async function startWorkflow(workflow: string, inputs?: Record<string, string>): Promise<StartResult> {
  const target = dispatchTarget(process.env);
  if (!target) return { started: false, reason: "No GITHUB_DISPATCH_TOKEN is set." };
  try {
    const request = dispatchRequest(target, workflow, inputs);
    const res = await quick(request.url, request.init, 6000);
    return res.ok ? { started: true } : { started: false, reason: dispatchProblem(res.status) };
  } catch (error) {
    return { started: false, reason: error instanceof Error ? error.message : "Could not reach GitHub." };
  }
}

export async function startRenderWorker(): Promise<StartResult> {
  const target = dispatchTarget(process.env);
  if (!target) return { started: false, reason: "No GITHUB_DISPATCH_TOKEN is set, so the worker starts on its timer." };
  try {
    const waiting = activeRunsRequest(target, RENDER_WORKFLOW, "queued");
    const res = await quick(waiting.url, waiting.init, 4000);
    if (res.ok) {
      const data = (await res.json()) as { total_count?: number };
      if ((data.total_count ?? 0) > 0) return { started: false, reason: "A run is already waiting to start." };
    }
    const request = dispatchRequest(target, RENDER_WORKFLOW);
    const started = await quick(request.url, request.init, 6000);
    if (started.status === 204) return { started: true };
    return { started: false, reason: dispatchProblem(started.status) };
  } catch (error) {
    return { started: false, reason: error instanceof Error ? error.message : "Could not reach GitHub." };
  }
}

// Starts a run of the render workflow that installs every voice engine and
// checks that each can record. The worker reports the result to the app,
// where the System check page shows it. Unlike a normal start, this is sent
// even when a run is waiting: a waiting run would not do the check.
export async function startVoiceCheck(): Promise<StartResult> {
  const target = dispatchTarget(process.env);
  if (!target) return { started: false, reason: "The app cannot start the worker itself yet (no GITHUB_DISPATCH_TOKEN in Vercel). Start it by hand instead: GitHub → Actions → video-renderer → Run workflow → tick “check_voices”." };
  try {
    const request = dispatchRequest(target, RENDER_WORKFLOW, { check_voices: "true" });
    const started = await quick(request.url, request.init, 6000);
    if (started.status === 204) return { started: true };
    return { started: false, reason: dispatchProblem(started.status) };
  } catch (error) {
    return { started: false, reason: error instanceof Error ? error.message : "Could not reach GitHub." };
  }
}

// Calls one of the app's own cron routes so queued work starts at once. Only
// the request has to be sent; the route carries on by itself, so this waits
// briefly and moves on.
//
// The backup address is tried first (it keeps working when the owner's own
// domain does not), then the others. A call that is still running when we
// stop waiting counts as made; one that cannot connect at all moves on to the
// next address.
export async function kickApp(path: "/api/cron/worker" | "/api/cron/publish" | `/api/cron/evergreen${string}`): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  let bases = [appBase(process.env)].filter((b): b is string => Boolean(b));
  if (adminConfigured()) {
    try {
      bases = machineOrder(await readAppAddresses(createAdminClient()), bases);
    } catch {
      // The addresses from the environment are used.
    }
  }
  for (const base of bases) {
    try {
      await quick(`${base}${path}`, { headers: { Authorization: `Bearer ${secret}`, "User-Agent": APP_AGENT } }, 1500);
      return true;
    } catch (error) {
      // Still working when we stopped waiting: the route carries on by itself.
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return true;
      // Could not connect here: the next address is tried.
    }
  }
  return false;
}

export type WorkerStatus =
  | { configured: false }
  | { configured: true; reachable: true; lastRun: { at: string; state: string; conclusion: string | null } | null }
  | { configured: true; reachable: false; reason: string };

// Asks GitHub about the render workflow's latest run: proves the token is
// accepted, and says when the worker last ran and how it ended.
export async function renderWorkerStatus(): Promise<WorkerStatus> {
  return workflowStatus(RENDER_WORKFLOW);
}

// The same for any of the app's GitHub Actions workflows (by file name).
export async function workflowStatus(workflow: string): Promise<WorkerStatus> {
  const target = dispatchTarget(process.env);
  if (!target) return { configured: false };
  try {
    const request = latestRunRequest(target, workflow);
    const res = await quick(request.url, request.init, 6000);
    if (!res.ok) return { configured: true, reachable: false, reason: dispatchProblem(res.status) };
    const data = (await res.json()) as { workflow_runs?: { created_at: string; status: string; conclusion: string | null }[] };
    const run = data.workflow_runs?.[0];
    return { configured: true, reachable: true, lastRun: run ? { at: run.created_at, state: run.status, conclusion: run.conclusion } : null };
  } catch (error) {
    return { configured: true, reachable: false, reason: error instanceof Error ? error.message : "Could not reach GitHub." };
  }
}
