// The system check: one list of plain answers to "is each part working?",
// grouped by the stage of the journey from an idea to a published post. The
// pure parts live here so they can be tested; the live checks are in
// system-check.ts.

export type CheckState = "ok" | "attention" | "problem" | "off";
export type StageId = "foundations" | "brand" | "ai" | "background" | "production" | "publishing";

export type Check = {
  id: string;
  stage: StageId;
  label: string;
  state: CheckState;
  // What was found, in one or two sentences.
  detail: string;
  // What to do about it, when something is needed.
  fix?: string;
  // Where in the app to do it.
  href?: string;
};

// One link of the chain from a written post to a published one: has it ever
// happened on this brand?
export type Proof = { label: string; done: boolean; detail: string; href?: string };

export type SystemReport = { brand: string; ranAt: string; checks: Check[]; proofs: Proof[] };

export const STAGES: { id: StageId; title: string; about: string }[] = [
  { id: "foundations", title: "1. Foundations", about: "The database, the worker password and the app's own address. Everything else stands on these." },
  { id: "brand", title: "2. Brand Brain", about: "What the writer and the designer know about your brand." },
  { id: "ai", title: "3. AI models", about: "The models that research, write and review, with a spare when one fails." },
  { id: "background", title: "4. Background work", about: "The timers and workers that do the work while the app is closed." },
  { id: "production", title: "5. Writing, voice, video and slides", about: "What has actually been produced, and anything that is stuck." },
  { id: "publishing", title: "6. Scheduling and publishing", about: "Posting times and the accounts posts go out to." },
];

export const STATE_LABEL: Record<CheckState, string> = {
  ok: "Working",
  attention: "Needs attention",
  problem: "Not working",
  off: "Optional, not set up",
};

// ------------------------------------------------------------------ callers
// Who called a background route, told apart by how each caller names itself.
export type Via = "database timer" | "GitHub" | "the app" | "by hand";
export const GITHUB_AGENT = "creator-engine-github";
export const APP_AGENT = "creator-engine-app";

export function callerOf(userAgent: string | null | undefined): Via {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.startsWith("pg_net")) return "database timer";
  if (ua.includes(GITHUB_AGENT)) return "GitHub";
  if (ua.includes(APP_AGENT)) return "the app";
  return "by hand";
}

// ------------------------------------------------------------------ time
export function minutesSince(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return Math.max(0, (now.getTime() - at) / 60_000);
}

// "just now", "12 minutes ago", "3 hours ago", "5 days ago".
export function ago(iso: string | null | undefined, now: Date = new Date()): string {
  const minutes = minutesSince(iso, now);
  if (minutes === null) return "never";
  if (minutes < 1.5) return "just now";
  if (minutes < 90) return `${Math.round(minutes)} minutes ago`;
  const hours = minutes / 60;
  if (hours < 36) return `${Math.round(hours)} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

// ------------------------------------------------------------------ timer
// The database timer checks every ten minutes and calls the app when there is
// work, and at least every half hour (migration 0036). One missed half-hour
// call still counts as working; more than that means it has stopped.
export const TIMER_EVERY_MINUTES = 30;
export const TIMER_STALE_MINUTES = 65;

export function timerCheck(lastSeen: string | null, now: Date = new Date()): Pick<Check, "state" | "detail" | "fix"> {
  const minutes = minutesSince(lastSeen, now);
  if (minutes === null) {
    return {
      state: "attention",
      detail: "The database timer has not called the app since this check was added. It calls at least every half hour, so look again in 30 minutes.",
      fix: "If it still has not called by then: in Supabase, run migration 0026_database_timer.sql and then the one-line statement that stores the app address and worker password.",
    };
  }
  if (minutes <= TIMER_STALE_MINUTES) return { state: "ok", detail: `The database timer last called the app ${ago(lastSeen, now)}. It calls when there is work, and at least every half hour.` };
  return {
    state: "problem",
    detail: `The database timer last called the app ${ago(lastSeen, now)}; it should call at least every half hour.`,
    fix: "In Supabase, run the one-line statement that stores the app address and worker password again (the password or address may have changed), and check that the project is not paused.",
  };
}

// ------------------------------------------------------------------ database
// One thing each recent migration adds, to tell which have been applied.
// "accepts" is for an update that only widens what a column may hold: the
// probe tries to save a row that names no real brand, which the database
// refuses either way, and the reason it gives tells which update is in place.
export type MigrationProbe = { file: string; table: string; column?: string; accepts?: { column: string; value: string } };
export const MIGRATION_PROBES: MigrationProbe[] = [
  { file: "0020_social_publishing.sql", table: "publish_jobs" },
  { file: "0022_evergreen_bank.sql", table: "evergreen_posts" },
  { file: "0023_brand_kit_music_preset.sql", table: "brand_kits", column: "music_preset" },
  { file: "0024_playbook_and_post_music.sql", table: "playbook_items" },
  { file: "0025_slide_images.sql", table: "content_items", column: "slides_status" },
  { file: "0027_posting_schedule.sql", table: "brands", column: "posting_schedule" },
  { file: "0028_brand_identity.sql", table: "brand_kits", column: "identity" },
  { file: "0029_linkedin.sql", table: "social_connections", accepts: { column: "platform", value: "linkedin" } },
];

// A brand id no brand has, for the "accepts" probes.
export const NO_BRAND = "00000000-0000-0000-0000-000000000000";
// The database's answer to such a probe: a refused value (23514, a check
// constraint) means the update is missing; anything else means it is there.
export const acceptsValue = (code: string | null | undefined): boolean => code !== "23514";

export function databaseCheck(missing: string[]): Pick<Check, "state" | "detail" | "fix"> {
  if (missing.length === 0) return { state: "ok", detail: "Every database update the app needs has been applied." };
  return {
    state: "problem",
    detail: `${missing.length} database update${missing.length === 1 ? " is" : "s are"} missing: ${missing.join(", ")}.`,
    fix: "In Supabase → SQL Editor, paste and run each missing file from supabase/migrations, in order.",
  };
}

// ------------------------------------------------------------------ summary
export function tally(checks: Check[]): Record<CheckState, number> {
  const count: Record<CheckState, number> = { ok: 0, attention: 0, problem: 0, off: 0 };
  for (const c of checks) count[c.state] += 1;
  return count;
}

export function verdict(checks: Check[]): { tone: "ok" | "attention" | "problem"; text: string } {
  const count = tally(checks);
  if (count.problem > 0) {
    return { tone: "problem", text: `${count.problem} part${count.problem === 1 ? " is" : "s are"} not working${count.attention > 0 ? `, and ${count.attention} more need${count.attention === 1 ? "s" : ""} attention` : ""}. Each one says what to do.` };
  }
  if (count.attention > 0) return { tone: "attention", text: `Nothing is broken. ${count.attention} part${count.attention === 1 ? " needs" : "s need"} attention; each one says what to do.` };
  return { tone: "ok", text: "Everything that is needed is working." };
}

// How far along the chain from a written post to a published one this brand is.
export function proofSummary(proofs: Proof[]): string {
  const done = proofs.filter((p) => p.done).length;
  if (proofs.length === 0) return "";
  if (done === proofs.length) return "Every step from a written post to a published one has happened at least once.";
  const next = proofs.find((p) => !p.done);
  return `${done} of ${proofs.length} steps have happened at least once. Next: ${next?.label.toLowerCase() ?? ""}.`;
}

// AI calls over a period, as a plain sentence and a state.
export function aiHistoryCheck(ok: number, failed: number, lastOk: string | null, hasModels: boolean, now: Date = new Date()): Pick<Check, "state" | "detail" | "fix"> {
  if (!hasModels) return { state: "off", detail: "No model is switched on, so there is no history to judge." };
  if (ok === 0 && failed === 0) return { state: "attention", detail: "No AI call has been made in the last 7 days.", fix: "Press “Test an AI model now” below, or queue a post, to confirm the models answer." };
  if (ok === 0) return { state: "problem", detail: `All ${failed} AI calls in the last 7 days failed.`, fix: "Open AI Gateway, press Test on each provider, and replace any key that is refused." };
  const share = Math.round((ok / (ok + failed)) * 100);
  const detail = `${ok} of ${ok + failed} AI calls in the last 7 days succeeded (${share}%); the last success was ${ago(lastOk, now)}. Failed calls are retried on the next model automatically.`;
  return share < 50 ? { state: "attention", detail, fix: "More than half the calls fail before a model answers. In AI Gateway, switch off the models that always fail so the good ones are tried first." } : { state: "ok", detail };
}

// The nightly database backup (the database-backup workflow, which saves an
// encrypted copy on the repository's "backup" branch). `lastAt` is when the
// branch was last written; `known` is false when GitHub could not be asked.
export const BACKUP_STALE_HOURS = 36;
export function backupCheck(lastAt: string | null, known: boolean, now: Date = new Date()): Pick<Check, "state" | "detail" | "fix"> {
  const setup = "In GitHub → Settings → Secrets and variables → Actions, add SUPABASE_DB_URL (Supabase → Connect → Session pooler, with your database password) and BACKUP_PASSPHRASE (20+ characters, kept in your password manager), then Actions → database-backup → Run workflow. Details: docs/BACKUP.md.";
  if (!known) return { state: "attention", detail: "GitHub could not be asked when the last database backup was made." };
  if (!lastAt) return { state: "attention", detail: "No nightly database backup has been made yet.", fix: setup };
  const hours = (now.getTime() - new Date(lastAt).getTime()) / 3_600_000;
  if (hours <= BACKUP_STALE_HOURS) return { state: "ok", detail: `The last encrypted database backup was saved ${ago(lastAt, now)}. The last 30 nights are kept on the backup branch.` };
  return {
    state: "problem",
    detail: `The last database backup was saved ${ago(lastAt, now)}; one is made every night.`,
    fix: "Open GitHub → Actions → database-backup and read the failed run's message (most often a changed database password in SUPABASE_DB_URL).",
  };
}
