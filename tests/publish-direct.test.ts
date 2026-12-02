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
    expect((yml.match(/if: steps\.due\.outputs\.go == 'yes'/g) ?? []).length).toBe(4);
  });
  it("passes the keys the publishing code reads, and loads its server-only modules", () => {
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "META_APP_ID", "META_APP_SECRET", "APP_URL"]) expect(yml).toMatch(new RegExp(`\\n\\s+${name}: \\$\\{\\{ secrets\\.`));
    expect(yml).toContain("NODE_OPTIONS: --conditions=react-server");
    expect(yml).toContain("npx tsx scripts/publish-direct.ts");
  });
});
