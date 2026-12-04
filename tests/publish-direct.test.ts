import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const yml = readFileSync(".github/workflows/publish-direct.yml", "utf8");

describe("publishing from GitHub while the app is paused", () => {
  it("is off unless the owner turns it on, so copies of this repository do nothing", () => {
    expect(yml).toContain("if: vars.PUBLISH_FROM_GITHUB == 'on'");
  });
  it("installs and publishes only when a post or a Story part is due", () => {
    expect(yml).toContain("publish_jobs?select=id&status=eq.queued&scheduled_at=lte.");
    expect(yml).toContain("action=eq.social.instagram_story_pending");
    expect((yml.match(/if: steps\.due\.outputs\.go == 'yes'/g) ?? []).length).toBe(5);
    // ffmpeg is installed only for the read-only video check, not for publishing.
    expect(yml).toContain("if: steps.due.outputs.go == 'yes' && github.event.inputs.check_post != ''");
  });
  it("checks every typed value of a manual run before the script sees it, and never pastes one into the shell", () => {
    for (const name of ["UNTIL", "REPORT", "CHECK", "RETRY"]) expect(yml).toContain(`if [ -n "$${name}" ] && ! printf '%s' "$${name}" | grep -E`);
    const runBlocks = yml.split("\n").filter((line) => /^\s+(if \[|echo|base=|posts=|story=|now=|since=)/.test(line));
    expect(runBlocks.some((line) => line.includes("${{"))).toBe(false);
  });
  it("passes the keys the publishing code reads, and loads its server-only modules", () => {
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "META_APP_ID", "META_APP_SECRET", "APP_URL"]) expect(yml).toMatch(new RegExp(`\\n\\s+${name}: \\$\\{\\{ secrets\\.`));
    expect(yml).toContain("NODE_OPTIONS: --conditions=react-server");
    expect(yml).toContain("npx tsx scripts/publish-direct.ts");
  });
});

describe("Supabase starts the GitHub publisher on time (migration 0037)", () => {
  const sql = readFileSync("supabase/migrations/0037_github_publisher_trigger.sql", "utf8");
  it("starts this very workflow, on main, only when a post or Story part is due", () => {
    expect(sql).toContain("/actions/workflows/publish-direct.yml/dispatches");
    expect(sql).toContain("jsonb_build_object('ref', 'main')");
    expect(sql).toMatch(/publish_jobs[\s\S]*status = 'queued' and scheduled_at <= now\(\)/);
    expect(sql).toContain("social.instagram_story_pending");
    // A Story whose parts are all posted no longer wakes anything.
    expect(sql).toMatch(/not exists \([\s\S]*social\.instagram_story_done[\s\S]*d\.entity_id = p\.entity_id/);
  });
  it("keeps the repository and token in the Vault and does nothing without them", () => {
    expect(sql).toContain("vault.create_secret(trim(p_token), 'github_publisher_token'");
    expect(sql).toMatch(/if v_repo is null or v_token is null then\s+return null;/);
    expect(sql).toContain("revoke all on function private.start_github_publisher() from public, anon, authenticated;");
  });
});
