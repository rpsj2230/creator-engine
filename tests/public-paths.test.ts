import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/public-paths";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

// Every address a machine without a session calls: the GitHub Actions
// workflows, the render worker, and Vercel Cron.
function machinePaths(): string[] {
  const sources = [
    ...readdirSync(path.join(root, ".github/workflows")).map((f) => read(`.github/workflows/${f}`)),
    read("scripts/render-worker.ts"),
    read("vercel.json"),
  ];
  return [...new Set(sources.flatMap((text) => text.match(/\/api\/[a-z0-9/_-]+/gi) ?? []))].sort();
}

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? routeFiles(full) : name === "route.ts" ? [full] : [];
  });
}

describe("the sign-in guard and the background workers", () => {
  it("lets through every address the workers and Vercel Cron call", () => {
    const paths = machinePaths();
    // If this list is ever empty the test is not looking at anything.
    expect(paths).toEqual(expect.arrayContaining(["/api/cron/worker", "/api/cron/publish", "/api/cron/evergreen", "/api/cron/research", "/api/render/claim", "/api/render/complete", "/api/render/voice-claim", "/api/render/voice-complete"]));
    for (const p of paths) expect(isPublicPath(p), `${p} would be redirected to the login page`).toBe(true);
    expect(isPublicPath("/api/render/asset/3f2504e0-4f89-11d3-9a0c-0305e82c3301")).toBe(true);
  });

  it("means every such route checks the worker password itself", () => {
    const files = [...routeFiles(path.join(root, "src/app/api/cron")), ...routeFiles(path.join(root, "src/app/api/render"))];
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(/cronAuthorized\(request\)|process\.env\.CRON_SECRET/.test(source), `${path.relative(root, file)} has no password check`).toBe(true);
      expect(source).toMatch(/401/);
    }
  });

  it("keeps everything else behind sign-in", () => {
    for (const p of ["/", "/content", "/brain/playbook", "/api/media/abc", "/api/export/schedule", "/api/social/youtube/connect", "/api/renderer", "/api/cronjob", "/loginx"]) {
      expect(isPublicPath(p), p).toBe(false);
    }
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/auth/callback")).toBe(true);
    expect(isPublicPath("/api/health")).toBe(true);
  });
});
