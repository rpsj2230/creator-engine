import "server-only";
import { activeRunsRequest, appBase, dispatchProblem, dispatchRequest, dispatchTarget, RENDER_WORKFLOW } from "./worker-dispatch-core";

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

// Calls one of the app's own cron routes so queued work starts at once. Only
// the request has to be sent; the route carries on by itself, so this waits
// briefly and moves on.
export async function kickApp(path: "/api/cron/worker" | "/api/cron/publish" | `/api/cron/evergreen${string}`): Promise<boolean> {
  const base = appBase(process.env);
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return false;
  try {
    await quick(`${base}${path}`, { headers: { Authorization: `Bearer ${secret}` } }, 1500);
  } catch {
    // A timeout here is expected: the route keeps working after we stop waiting.
  }
  return true;
}
