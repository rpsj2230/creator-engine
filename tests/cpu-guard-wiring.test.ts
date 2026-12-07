import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { CPU_THRESHOLDS } from "@/lib/cpu-guard-core";

const sql = readFileSync("supabase/migrations/0038_cpu_guard.sql", "utf8");
const read = (path: string) => readFileSync(path, "utf8");

describe("the CPU guard in the database (migration 0038)", () => {
  it("uses the same steps as the app", () => {
    for (const [stage, share] of CPU_THRESHOLDS) expect(sql).toContain(`when p_used >= p_allowance * ${share.toFixed(2)} then ${stage}`);
    expect(sql).toContain("allowance_ms bigint not null default 14400000");
  });
  it("asks the guard before the timer calls the app, and never stops the timer when the guard fails", () => {
    expect(sql).toMatch(/create or replace function private\.call_app\(p_path text\)[\s\S]*private\.cpu_may_call\(p_path, v_stage, now\(\)\)[\s\S]*exception when others then\s+v_allowed := true;/);
  });
  it("from 80% calls only the publisher, for a post GitHub has not sent 20 minutes after its time", () => {
    expect(sql).toMatch(/else p_path = '\/api\/cron\/publish' and exists \([\s\S]*j\.status = 'queued' and j\.scheduled_at <= p_at - interval '20 minutes'/);
  });
  it("in slow mode calls the worker every two hours, the dispatcher every three, and the evergreen writer never", () => {
    expect(sql).toContain("when '/api/cron/worker' then extract(hour from (p_at at time zone 'UTC'))::int % 2 = 0");
    expect(sql).toContain("when '/api/cron/dispatch' then extract(hour from (p_at at time zone 'UTC'))::int % 3 = 0");
    expect(sql).toContain("when '/api/cron/evergreen' then false");
  });
  it("lets only the server read and write the counts", () => {
    expect(sql).toContain("alter table public.cpu_usage enable row level security;");
    expect(sql).toContain("alter table public.cpu_guard enable row level security;");
    for (const fn of ["cpu_guard_state()", "add_cpu_usage(integer)", "claim_cpu_alert(integer)", "set_cpu_reading(bigint, timestamptz, bigint)"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    }
  });
  it("refuses a report of more than an hour at once", () => {
    expect(sql).toContain("if p_ms is null or p_ms < 0 or p_ms > 3600000 then");
  });
});

describe("the CPU guard in the app", () => {
  it("counts every page, button and machine route", () => {
    expect(read("src/lib/brand.ts")).toMatch(/export const getUser = cache\(async \(\): Promise<AppUser> => \{\s+noteCpu\(\);/);
    expect(read("src/lib/cron-auth.ts")).toMatch(/export function cronAuthorized\(request: NextRequest\): boolean \{\s+noteCpu\(\);/);
    expect(read("src/proxy.ts")).toContain("event.waitUntil(flushCpu()");
  });
  it("refuses machine routes in the proxy from 80%, before any work", () => {
    const proxy = read("src/proxy.ts");
    expect(proxy).toMatch(/if \(isMachinePath\(path\)\) \{[\s\S]*machineRouteAllowed\(path, state\.stage\)[\s\S]*status: 503/);
  });
  it("keeps the meter importable by the proxy (no server-only)", () => {
    expect(read("src/lib/cpu-meter.ts")).not.toMatch(/^import "server-only"/m);
    expect(read("src/lib/cpu-guard-core.ts")).not.toMatch(/^import "server-only"/m);
  });
  it("slows the worker and the publisher's checks, and lets the owner's own writing through", () => {
    const worker = read("src/app/api/cron/worker/route.ts");
    expect(worker).toContain("dueUpkeep(upkeepRecord.log, new Date(), undefined, upkeepFactor(stage))");
    expect(worker).toContain('const writing = backgroundWritingAllowed(stage) || (asked && stage < CPU_STAGE.stop);');
    expect(worker).toContain("const results = writing ? await processQueue(");
    for (const task of ["hindi", "long", "course", "companions", "questions", "archive"]) expect(worker).toContain(`whenWriting("${task}"`);
    expect(read("src/lib/content/queue.ts")).toContain('kickApp("/api/cron/worker?asked=1")');
    expect(read("src/app/api/cron/publish/route.ts")).toContain("upkeepFactor(stage)");
  });
  it("shows the banner on every page and stops pages re-reading themselves in slow mode", () => {
    expect(read("src/app/(app)/layout.tsx")).toContain("<CpuGuardBanner zone=");
    expect(read("src/components/cpu-guard-banner.tsx")).toContain("data-cpu-stage={state.stage}");
    expect(read("src/components/auto-refresh.tsx")).toContain('[data-cpu-stage]');
  });
});

describe("telling the guard Vercel's figure (vercel-usage.yml)", () => {
  const yml = read(".github/workflows/vercel-usage.yml");
  it("is started by hand only, and checks every typed value before the script sees it", () => {
    expect(yml).toContain("workflow_dispatch:");
    expect(yml).not.toContain("schedule:");
    for (const name of ["USED", "ENDS", "ALLOWANCE"]) expect(yml).toContain(`if [ -n "$${name}" ] && ! printf '%s' "$${name}" | grep -E`);
    const runLines = yml.split("\n").filter((line) => /^\s+(if \[|echo)/.test(line));
    expect(runLines.some((line) => line.includes("${{"))).toBe(false);
  });
  it("runs the script with the database secrets", () => {
    expect(yml).toContain("SUPABASE_SECRET_KEY: ${{ secrets.SUPABASE_SECRET_KEY }}");
    expect(yml).toContain("npx tsx scripts/vercel-usage.ts");
  });
});
