// Starting background work the moment there is some, instead of waiting for a
// timer. Two kinds of work exist:
//
//   - work the app does itself (writing, reviewing, publishing): the app calls
//     its own cron route;
//   - work that needs FFmpeg (videos, slide images): the app asks GitHub to
//     start the render workflow, which needs a token with permission to do so.
//
// Pure helpers live here so they can be tested; the calls are in worker-dispatch.ts.

export type Env = Record<string, string | undefined>;
export type DispatchTarget = { repo: string; ref: string; token: string };

export const RENDER_WORKFLOW = "render.yml";
// The owner as presenter: looks prepared and lip-sync made in parts, side by side.
export const PRESENTER_WORKFLOW = "presenter.yml";

// Where and how to start a workflow, or null when it is not set up. The
// repository and branch come from Vercel's own variables for the connected
// repository, so only the token has to be added by hand.
export function dispatchTarget(env: Env): DispatchTarget | null {
  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) return null;
  const repo = env.GITHUB_REPO?.trim() || (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}` : "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return null;
  const ref = env.GITHUB_DISPATCH_REF?.trim() || env.VERCEL_GIT_COMMIT_REF?.trim() || "main";
  return { repo, ref, token };
}

const githubHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "creator-engine",
});

// `inputs` are the workflow's own switches (for example check_voices), sent as text.
export function dispatchRequest(target: DispatchTarget, workflow: string, inputs?: Record<string, string>): { url: string; init: { method: string; headers: Record<string, string>; body: string } } {
  return {
    url: `https://api.github.com/repos/${target.repo}/actions/workflows/${workflow}/dispatches`,
    init: { method: "POST", headers: { ...githubHeaders(target.token), "Content-Type": "application/json" }, body: JSON.stringify(inputs && Object.keys(inputs).length > 0 ? { ref: target.ref, inputs } : { ref: target.ref }) },
  };
}

// The runs of a workflow that are waiting or running, to avoid starting another.
export function activeRunsRequest(target: DispatchTarget, workflow: string, status: "queued" | "in_progress"): { url: string; init: { headers: Record<string, string> } } {
  return { url: `https://api.github.com/repos/${target.repo}/actions/workflows/${workflow}/runs?status=${status}&per_page=1`, init: { headers: githubHeaders(target.token) } };
}

// The most recent run of a workflow, whatever its state: proof that the token
// works, and when the worker last ran.
export function latestRunRequest(target: DispatchTarget, workflow: string): { url: string; init: { headers: Record<string, string> } } {
  return { url: `https://api.github.com/repos/${target.repo}/actions/workflows/${workflow}/runs?per_page=1`, init: { headers: githubHeaders(target.token) } };
}

// The app's own public address, for calling its own routes.
export function appBase(env: Env): string | null {
  const host = env.APP_BASE_URL?.trim() || env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim();
  if (!host) return null;
  const url = /^https?:\/\//.test(host) ? host : `https://${host}`;
  return url.replace(/\/+$/, "");
}

// A plain explanation of a GitHub refusal, for the owner.
export function dispatchProblem(status: number): string {
  if (status === 401) return "GitHub did not accept the token: it may have expired. Create a new one and update GITHUB_DISPATCH_TOKEN in Vercel.";
  if (status === 403) return "The token is not allowed to start workflows: give it the “Actions: Read and write” permission for this repository.";
  if (status === 404) return "GitHub could not find the repository or workflow with this token: make sure the token covers this repository.";
  if (status === 422) return "GitHub refused the request: the workflow may be disabled, or the branch name is wrong.";
  return `GitHub answered with status ${status}.`;
}

// GitHub refused to start a run: the run failed within seconds without
// running a single step (on a private repository, when the month's free
// minutes are used up and no spending is allowed, or a payment failed).
export type RunInfo = { id: number; conclusion: string | null; status: string; created_at: string; run_started_at?: string | null; updated_at?: string | null };
export type JobInfo = { steps?: unknown[] | null; started_at?: string | null; completed_at?: string | null; conclusion?: string | null };
export function refusedByGitHub(run: RunInfo | null, jobs: JobInfo[]): boolean {
  if (!run || run.status !== "completed" || run.conclusion !== "failure") return false;
  if (jobs.length === 0) return true;
  return jobs.every((j) => (j.steps ?? []).length === 0);
}

// The jobs of a run (to tell a refused start from a real failure).
export function runJobsRequest(target: DispatchTarget, runId: number): { url: string; init: { headers: Record<string, string> } } {
  return { url: `https://api.github.com/repos/${target.repo}/actions/runs/${runId}/jobs?per_page=5`, init: { headers: githubHeaders(target.token) } };
}

// While GitHub refuses, the app asks again at most this often (each attempt
// is a failed run in the Actions list, though it costs no minutes).
export const REFUSED_RETRY_MS = 60 * 60_000;
