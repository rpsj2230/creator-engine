import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { backupCheck } from "@/lib/system-check-core";

const now = new Date("2026-11-25T12:00:00Z");

describe("the nightly database backup in the System check", () => {
  it("is fine when a backup was saved in the last day and a half", () => {
    expect(backupCheck("2026-11-24T20:40:00Z", true, now).state).toBe("ok");
  });
  it("says how to set it up when none has been made", () => {
    const check = backupCheck(null, true, now);
    expect(check.state).toBe("attention");
    expect(check.fix).toContain("SUPABASE_DB_URL");
    expect(check.fix).toContain("BACKUP_PASSPHRASE");
  });
  it("is a problem when the last one is older than a night and a half", () => {
    expect(backupCheck("2026-11-22T20:40:00Z", true, now).state).toBe("problem");
  });
  it("does not guess when GitHub could not be asked", () => {
    expect(backupCheck(null, false, now).state).toBe("attention");
  });
});

describe("the backup workflow", () => {
  const workflow = readFileSync(".github/workflows/db-backup.yml", "utf8");
  it("encrypts every file before it is saved, and stops without a passphrase", () => {
    expect(workflow).toContain("--symmetric --cipher-algo AES256");
    expect(workflow).toContain('if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]');
    expect(workflow).toMatch(/shred -u "\$name\.sql\.gz"/);
    expect(workflow).toContain("An unencrypted file reached the backup folder");
  });
  it("uses Supabase's documented dump commands over the session pooler", () => {
    expect(workflow).toContain("--role-only");
    expect(workflow).toContain('--use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"');
    expect(workflow).toContain("Session pooler");
  });
  it("keeps 30 nights on the backup branch as one commit", () => {
    expect(workflow).toContain("KEEP_NIGHTS: 30");
    expect(workflow).toContain("git push -q --force \"$repo\" HEAD:backup");
  });
});
