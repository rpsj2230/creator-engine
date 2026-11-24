import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { activeRunsRequest, appBase, dispatchProblem, dispatchRequest, dispatchTarget, RENDER_WORKFLOW } from "@/lib/worker-dispatch-core";

const root = path.resolve(import.meta.dirname, "..");

describe("dispatchTarget", () => {
  it("is off without a token, whatever else is set", () => {
    expect(dispatchTarget({})).toBeNull();
    expect(dispatchTarget({ VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r" })).toBeNull();
    expect(dispatchTarget({ GITHUB_DISPATCH_TOKEN: "  " })).toBeNull();
  });
  it("needs only the token on Vercel: the repository and branch come from the deployment", () => {
    expect(dispatchTarget({ GITHUB_DISPATCH_TOKEN: " t ", VERCEL_GIT_REPO_OWNER: "owner", VERCEL_GIT_REPO_SLUG: "repo", VERCEL_GIT_COMMIT_REF: "main" })).toEqual({ repo: "owner/repo", ref: "main", token: "t" });
  });
  it("lets the repository and branch be set by hand, and refuses a malformed repository", () => {
    expect(dispatchTarget({ GITHUB_DISPATCH_TOKEN: "t", GITHUB_REPO: "a/b", GITHUB_DISPATCH_REF: "release" })).toEqual({ repo: "a/b", ref: "release", token: "t" });
    expect(dispatchTarget({ GITHUB_DISPATCH_TOKEN: "t", GITHUB_REPO: "a/b/../../c" })).toBeNull();
    expect(dispatchTarget({ GITHUB_DISPATCH_TOKEN: "t" })).toBeNull();
    expect(dispatchTarget({ GITHUB_DISPATCH_TOKEN: "t", GITHUB_REPO: "a/b" })?.ref).toBe("main");
  });
});

describe("requests to GitHub", () => {
  const target = { repo: "owner/repo", ref: "main", token: "secret-token" };
  it("starts the render workflow on the right branch", () => {
    const { url, init } = dispatchRequest(target, RENDER_WORKFLOW);
    expect(url).toBe("https://api.github.com/repos/owner/repo/actions/workflows/render.yml/dispatches");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ ref: "main" });
    expect(init.headers.Authorization).toBe("Bearer secret-token");
  });
  it("can switch on the voice check, which the workflow accepts", () => {
    const { init } = dispatchRequest(target, RENDER_WORKFLOW, { check_voices: "true" });
    expect(JSON.parse(init.body)).toEqual({ ref: "main", inputs: { check_voices: "true" } });
    expect(JSON.parse(dispatchRequest(target, RENDER_WORKFLOW, {}).init.body)).toEqual({ ref: "main" });
    const workflow = readFileSync(path.join(root, ".github/workflows", RENDER_WORKFLOW), "utf8");
    expect(workflow).toContain("check_voices:");
    expect(workflow).toContain("python3 scripts/check_voices.py");
  });
  it("can ask whether a run is already waiting", () => {
    expect(activeRunsRequest(target, RENDER_WORKFLOW, "queued").url).toBe("https://api.github.com/repos/owner/repo/actions/workflows/render.yml/runs?status=queued&per_page=1");
  });
  it("names a workflow file that exists and can be started by hand", () => {
    const workflow = readFileSync(path.join(root, ".github/workflows", RENDER_WORKFLOW), "utf8");
    expect(workflow).toContain("workflow_dispatch");
  });
  it("explains a refusal in plain words", () => {
    expect(dispatchProblem(401)).toMatch(/expired/);
    expect(dispatchProblem(403)).toMatch(/Actions: Read and write/);
    expect(dispatchProblem(404)).toMatch(/repository/);
    expect(dispatchProblem(500)).toMatch(/500/);
  });
});

describe("appBase", () => {
  it("finds the app's own address from the deployment", () => {
    expect(appBase({ VERCEL_PROJECT_PRODUCTION_URL: "my-app.vercel.app" })).toBe("https://my-app.vercel.app");
    expect(appBase({ VERCEL_URL: "preview-abc.vercel.app/" })).toBe("https://preview-abc.vercel.app");
    expect(appBase({ APP_BASE_URL: "http://localhost:3000/", VERCEL_URL: "x" })).toBe("http://localhost:3000");
    expect(appBase({})).toBeNull();
  });
});

describe("the database timer", () => {
  const sql = readFileSync(path.join(root, "supabase/migrations/0026_database_timer.sql"), "utf8");
  it("calls only routes that exist, and never contains the password", () => {
    const paths = [...sql.matchAll(/call_app\('(\/api\/cron\/[a-z-]+)'\)/g)].map((m) => m[1]);
    expect(paths.sort()).toEqual(["/api/cron/dispatch", "/api/cron/evergreen", "/api/cron/publish", "/api/cron/worker"]);
    for (const p of paths) expect(() => readFileSync(path.join(root, "src/app", p, "route.ts"), "utf8")).not.toThrow();
    expect(sql).not.toMatch(/[0-9a-f]{40,}/);
    expect(sql).toContain("revoke all on function private.call_app(text) from public, anon, authenticated");
  });
});
